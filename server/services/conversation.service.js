/**
 * Conversation Service
 * Manages turn-based conversation flow and state transitions
 */

const { TURN_PHASES, MATCH_STATES, TIMEOUTS, LIMITS } = require('../../shared/constants');

class ConversationService {
  constructor(redisService, dbService, questionService) {
    this.redis = redisService;
    this.db = dbService;
    this.questionService = questionService;
    this.turnTimers = new Map(); // Track active turn timers
  }

  /**
   * Complete a question turn
   */
  async completeQuestionTurn(matchId, userIndex, questionId) {
    const match = await this.redis.getMatch(matchId);
    if (!match) {
      throw new Error('Match not found');
    }

    // Validate it's the user's turn
    if (match.currentTurn !== userIndex) {
      throw new Error('Not your turn');
    }

    if (match.currentPhase !== TURN_PHASES.QUESTION) {
      throw new Error('Not in question phase');
    }

    // Get question and increment usage
    const question = this.questionService.selectQuestion(questionId);
    if (!question) {
      throw new Error('Question not found');
    }

    // Add to conversation log
    const logEntry = {
      turn: match.turnCount,
      type: 'question',
      userIndex,
      questionId,
      text: question.text,
      timestamp: Date.now()
    };

    match.conversationLog.push(logEntry);

    // Switch to response phase (same user answers)
    // Wait, no! The OTHER user answers!
    // So we switch turn AND phase
    match.currentPhase = TURN_PHASES.RESPONSE;
    // Keep currentTurn the same - the person who asked waits for answer

    await this.redis.updateMatch(matchId, match);

    // Log to database if users are registered
    if (match.users[0].userId && match.users[1].userId) {
      await this.db.addConversationTurn(
        matchId,
        match.turnCount,
        'question',
        userIndex,
        questionId,
        null
      );
      await this.db.incrementUserStats(match.users[userIndex].userId, 'total_questions_asked');
    }

    // Start response timeout timer
    this.startTurnTimer(matchId, TIMEOUTS.RESPONSE_TIMEOUT_MS);

    return { match, question };
  }

  /**
   * Complete a response turn
   */
  async completeResponseTurn(matchId, userIndex, responseText) {
    const match = await this.redis.getMatch(matchId);
    if (!match) {
      throw new Error('Match not found');
    }

    // The person who DIDN'T ask the question should be responding
    // But we stored currentTurn as the asker, so responder is the other index
    const responderIndex = (match.currentTurn + 1) % 2;
    
    if (responderIndex !== userIndex) {
      throw new Error('Not your turn to respond');
    }

    if (match.currentPhase !== TURN_PHASES.RESPONSE) {
      throw new Error('Not in response phase');
    }

    // Validate response length
    if (responseText.length > LIMITS.MAX_RESPONSE_LENGTH) {
      throw new Error('Response too long');
    }

    // Add to conversation log
    const logEntry = {
      turn: match.turnCount,
      type: 'response',
      userIndex,
      text: responseText,
      timestamp: Date.now()
    };

    match.conversationLog.push(logEntry);

    // Increment turn count
    match.turnCount++;

    // Check if we should show reveal option
    if (match.turnCount >= match.revealTurnThreshold && 
        match.state !== MATCH_STATES.REVEAL_VOTING) {
      match.state = MATCH_STATES.REVEAL_VOTING;
      match.currentPhase = TURN_PHASES.REVEAL_PROMPT;
    } else {
      // Switch to other player's question turn
      match.currentTurn = userIndex; // Now it's the responder's turn to ask
      match.currentPhase = TURN_PHASES.QUESTION;
    }

    await this.redis.updateMatch(matchId, match);

    // Log to database
    if (match.users[0].userId && match.users[1].userId) {
      await this.db.addConversationTurn(
        matchId,
        match.turnCount - 1,
        'response',
        userIndex,
        null,
        responseText
      );
      await this.db.incrementUserStats(match.users[userIndex].userId, 'total_responses_sent');
    }

    // Clear turn timer
    this.clearTurnTimer(matchId);

    // If switching to question phase, start new timer
    if (match.currentPhase === TURN_PHASES.QUESTION) {
      this.startTurnTimer(matchId, TIMEOUTS.RESPONSE_TIMEOUT_MS);
    }

    return { match };
  }
/**
   * Submit an Art Turn (Non-blocking, can happen anytime)
   */
  async submitArt(matchId, userIndex, artData) {
    const match = await this.redis.getMatch(matchId);
    if (!match) throw new Error('Match not found');

    // 1. Create Log Entry
    const logEntry = {
      turn: match.turnCount, // Keep current turn count
      type: 'art',           // NEW TYPE
      userIndex,
      artData,               // { pixels: [], res: 16 }
      timestamp: Date.now()
    };

    // 2. Add to Redis Log
    match.conversationLog.push(logEntry);
    await this.redis.updateMatch(matchId, match);

    // 3. Save to SQLite (Persistent)
    if (match.users[0].userId && match.users[1].userId) {
      await this.db.addConversationTurn(
        matchId,
        match.turnCount,
        'art',
        userIndex,
        null, // No question ID
        JSON.stringify(artData) // Store pixels as JSON string
      );
    }

    return { match, logEntry };
  }
  /**
   * Handle reveal vote
   */
  async voteReveal(matchId, userIndex, vote) {
    const match = await this.redis.getMatch(matchId);
    if (!match) {
      throw new Error('Match not found');
    }

    if (match.state !== MATCH_STATES.REVEAL_VOTING) {
      throw new Error('Not in reveal voting phase');
    }

    match.revealVotes[userIndex] = vote;

    // Check if both voted yes
    if (match.revealVotes[0] && match.revealVotes[1]) {
      match.state = MATCH_STATES.REVEALED;
      match.currentPhase = TURN_PHASES.REVEALED;
      
      await this.redis.updateMatch(matchId, match);

      // Mark as revealed in database
      if (match.users[0].userId && match.users[1].userId) {
        await this.db.markConversationRevealed(matchId);
        await this.db.incrementUserStats(match.users[0].userId, 'total_reveals');
        await this.db.incrementUserStats(match.users[1].userId, 'total_reveals');
      }

      return { revealed: true, match };
    }

    // Check if either voted no
    if (match.revealVotes[0] === false || match.revealVotes[1] === false) {
      // Continue anonymous
      match.state = MATCH_STATES.ACTIVE;
      match.revealVotes = [false, false];
      match.currentPhase = TURN_PHASES.QUESTION;
      
      await this.redis.updateMatch(matchId, match);
      
      return { revealed: false, match };
    }

    // Still waiting for other vote
    await this.redis.updateMatch(matchId, match);
    return { waiting: true, match };
  }

  /**
   * Send free text message (post-reveal)
   */
  async sendFreeTextMessage(matchId, userIndex, text) {
    const match = await this.redis.getMatch(matchId);
    if (!match) {
      throw new Error('Match not found');
    }

    if (match.state !== MATCH_STATES.REVEALED) {
      throw new Error('Chat not revealed yet');
    }

    const message = {
      type: 'free_text',
      userIndex,
      text,
      timestamp: Date.now()
    };

    match.conversationLog.push(message);
    await this.redis.updateMatch(matchId, match);

    return { match, message };
  }

  /**
   * End a conversation
   */
  async endConversation(matchId, reason = 'user_exit') {
    const match = await this.redis.getMatch(matchId);
    if (!match) {
      return null;
    }

    match.state = MATCH_STATES.ENDED;
    match.endedAt = Date.now();
    match.endReason = reason;

    await this.redis.updateMatch(matchId, match);

    // Update database
    if (match.users[0].userId && match.users[1].userId) {
      await this.db.endConversation(matchId, match.turnCount);
      
      // Update longest conversation stat if needed
      for (const user of match.users) {
        const stats = await this.db.getOrCreateUserStats(user.userId);
        if (match.turnCount > stats.longest_conversation) {
          await this.db.db.prepare(`
            UPDATE user_stats 
            SET longest_conversation = ? 
            WHERE user_id = ?
          `).run(match.turnCount, user.userId);
        }
      }
    }

    // Clear timer
    this.clearTurnTimer(matchId);

    // Clean up match from Redis after a delay
    setTimeout(async () => {
      await this.redis.deleteMatch(matchId);
    }, 60000); // Keep for 1 minute for any final messages

    return match;
  }

  /**
   * Start a turn timer (for timeouts)
   */
  startTurnTimer(matchId, timeoutMs) {
    this.clearTurnTimer(matchId); // Clear any existing timer

    const timer = setTimeout(async () => {
      await this.handleTurnTimeout(matchId);
    }, timeoutMs);

    this.turnTimers.set(matchId, timer);
  }

  /**
   * Clear a turn timer
   */
  clearTurnTimer(matchId) {
    const timer = this.turnTimers.get(matchId);
    if (timer) {
      clearTimeout(timer);
      this.turnTimers.delete(matchId);
    }
  }

  /**
   * Handle turn timeout
   */
  async handleTurnTimeout(matchId) {
    console.log(`⏰ Turn timeout for match ${matchId}`);
    
    // Could implement various strategies here:
    // 1. Auto-end the conversation
    // 2. Send a reminder
    // 3. Switch to other player
    
    // For now, just mark it and let users manually exit
    const match = await this.redis.getMatch(matchId);
    if (match) {
      match.timedOut = true;
      await this.redis.updateMatch(matchId, match);
    }
  }

  /**
   * Get conversation history
   */
  async getConversationHistory(matchId) {
    const match = await this.redis.getMatch(matchId);
    if (match) {
      return match.conversationLog;
    }

    // If not in Redis, could fetch from database
    // (not implemented for now since matches are ephemeral)
    return null;
  }
}

module.exports = ConversationService;