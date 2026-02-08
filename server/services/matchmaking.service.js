/**
 * Matchmaking Service
 * Handles finding matches between users
 * 
 * FUTURE: This is where recommendation algorithms will be plugged in
 * - Engagement-based matching
 * - Collaborative filtering
 * - Reinforcement learning
 * - Randomness for diversity
 */

const { v4: uuidv4 } = require('uuid');
const { MATCH_STATES, TURN_PHASES, LIMITS } = require('../../shared/constants');

class MatchmakingService {
  constructor(redisService, dbService) {
    this.redis = redisService;
    this.db = dbService;
    this.matchingInterval = null;
  }

  /**
   * Start the matchmaking loop
   * Currently: Simple FIFO queue matching
   * FUTURE: Replace with sophisticated algorithm
   */
  startMatchmaking(intervalMs = 1000) {
    this.matchingInterval = setInterval(async () => {
      await this.processQueue();
    }, intervalMs);
    console.log('✅ Matchmaking service started');
  }

  stopMatchmaking() {
    if (this.matchingInterval) {
      clearInterval(this.matchingInterval);
      this.matchingInterval = null;
    }
  }

  /**
   * Add user to matchmaking queue
   */
  async addToQueue(sessionId, preferences = {}) {
    const session = await this.redis.getSession(sessionId);
    if (!session) {
      throw new Error('Session not found');
    }

    // Check daily limits
    if (session.userId) {
      const matchesRemaining = await this.getMatchesRemaining(session.userId);
      if (matchesRemaining <= 0) {
        throw new Error('Daily match limit reached');
      }
    }

    await this.redis.addToQueue(sessionId);
    
    // FUTURE: Store preferences for smarter matching
    // e.g., preferred conversation depth, topics, time of day, etc.
    
    return {
      queuePosition: await this.redis.getQueueSize(),
      estimatedWaitSeconds: 5 // placeholder
    };
  }

  /**
   * Remove user from queue
   */
  async removeFromQueue(sessionId) {
    await this.redis.removeFromQueue(sessionId);
  }

  /**
   * Process the matchmaking queue
   * CURRENT: Simple FIFO pairing
   * FUTURE: Smart matching based on:
   * - User engagement history
   * - Question preferences
   * - Conversation quality scores
   * - Collaborative filtering (users who liked similar questions)
   * - RL-based matching (maximize long-term engagement)
   */
  async processQueue() {
    const queueSize = await this.redis.getQueueSize();
    
    if (queueSize < 2) return; // Need at least 2 people
    
    // Pop two users from queue
    const sessionId1 = await this.redis.popFromQueue();
    const sessionId2 = await this.redis.popFromQueue();
    
    if (!sessionId1 || !sessionId2) return;
    
    // Validate sessions still exist
    const session1 = await this.redis.getSession(sessionId1);
    const session2 = await this.redis.getSession(sessionId2);
    
    if (!session1 || !session2) {
      // One session expired, put the valid one back
      if (session1) await this.redis.addToQueue(sessionId1);
      if (session2) await this.redis.addToQueue(sessionId2);
      return;
    }
    
    // FUTURE: Apply matching algorithm here instead of random pairing
    const match = await this.createMatch(session1, session2);
    
    return match;
  }

  /**
   * Create a new match between two users
   */
  async createMatch(session1, session2) {
    const matchId = uuidv4();
    
    // Randomly decide who goes first
    const firstTurn = Math.random() < 0.5 ? 0 : 1;
    
    // Calculate random number of turns until reveal prompt
    const revealTurnThreshold = Math.floor(
      Math.random() * (LIMITS.MAX_TURNS_FOR_REVEAL - LIMITS.MIN_TURNS_FOR_REVEAL + 1)
    ) + LIMITS.MIN_TURNS_FOR_REVEAL;
    
    const matchData = {
      matchId,
      users: [
        {
          sessionId: session1.sessionId,
          userId: session1.userId,
          pseudoName: session1.pseudoName,
          tier: session1.tier
        },
        {
          sessionId: session2.sessionId,
          userId: session2.userId,
          pseudoName: session2.pseudoName,
          tier: session2.tier
        }
      ],
      state: MATCH_STATES.ACTIVE,
      currentTurn: firstTurn,
      currentPhase: TURN_PHASES.QUESTION,
      turnCount: 0,
      conversationLog: [],
      revealVotes: [false, false],
      revealTurnThreshold,
      createdAt: Date.now()
    };
    
    await this.redis.createMatch(matchId, matchData);
    
    // Update sessions with current match
    await this.redis.updateSession(session1.sessionId, { currentMatchId: matchId });
    await this.redis.updateSession(session2.sessionId, { currentMatchId: matchId });
    
    // Create conversation record in database
    if (session1.userId && session2.userId) {
      await this.db.createConversation(matchId, session1.userId, session2.userId);
      await this.db.incrementMatchesToday(session1.userId);
      await this.db.incrementMatchesToday(session2.userId);
    }
    
    // Track metric
    await this.redis.incrementMetric('matches_created');
    
    console.log(`✅ Match created: ${matchId}`);
    
    return matchData;
  }

  /**
   * Get remaining matches for user today
   */
  async getMatchesRemaining(userId) {
    const user = await this.db.getUserById(userId);
    if (!user) return 0;
    
    const { TIERS } = require('../../shared/constants');
    const tier = TIERS[user.tier];
    const dailyLimit = tier.features.dailyMatches;
    
    if (dailyLimit === -1) return 999; // Unlimited
    
    const usedToday = await this.db.getMatchCountToday(userId);
    return Math.max(0, dailyLimit - usedToday);
  }

  /**
   * FUTURE IMPLEMENTATION PLACEHOLDER
   * 
   * Sophisticated matching algorithm using:
   * 1. Engagement scores (how long conversations last)
   * 2. Question preference similarity
   * 3. Conversation quality metrics
   * 4. Time-based patterns
   * 5. Collaborative filtering
   * 6. Reinforcement learning
   */
  async intelligentMatching(waitingUsers) {
    // TODO: Implement when we have enough data
    // 
    // Pseudocode:
    // 1. Calculate compatibility scores between all pairs
    // 2. Consider user engagement history
    // 3. Apply collaborative filtering (similar question preferences)
    // 4. Use RL model to predict conversation quality
    // 5. Add randomness factor for diversity
    // 6. Create optimal matches
    
    throw new Error('Not yet implemented - using simple FIFO for now');
  }

  /**
   * FUTURE: Question recommendation engine
   * Will be integrated with user preferences and history
   */
  async recommendQuestionsForMatch(matchId, turnCount) {
    // Placeholder for future ML-based recommendations
    // For now, handled by QuestionService
    return null;
  }
}

module.exports = MatchmakingService;