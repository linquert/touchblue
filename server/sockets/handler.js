/**
 * Enhanced Socket Handler
 * Comprehensive state management and synchronization
 */

const { v4: uuidv4 } = require('uuid');
const { SOCKET_EVENTS, TIERS } = require('../../shared/constants');

class SocketHandler {
  constructor(io, services) {
    this.io = io;
    this.redis = services.redis;
    this.db = services.db;
    this.matchmaking = services.matchmaking;
    this.conversation = services.conversation;
    this.question = services.question;
    this.word = services.word;
    this.sessionRecovery = services.sessionRecovery;
    
    // Track socket-to-session mapping
    this.socketSessions = new Map();
    
    this.setupEventHandlers();
  }

  setupEventHandlers() {
    this.io.on('connection', (socket) => {
      console.log(`🔌 Client connected: ${socket.id}`);
      
      this.setupHeartbeat(socket);
      this.registerEventListeners(socket);
    });
  }

  setupHeartbeat(socket) {
    socket.on('ping', () => {
      socket.emit('pong');
    });
  }

  registerEventListeners(socket) {
    // === CONNECTION & RECOVERY ===
    socket.on('recover_session', (data) => this.handleRecoverSession(socket, data));
    socket.on('sync_state', (data) => this.handleSyncState(socket, data));
    socket.on('graceful_disconnect', (data) => this.handleGracefulDisconnect(socket, data));
    socket.on('create_session', () => this.createNewSession(socket));

    // === MATCHMAKING ===
    socket.on(SOCKET_EVENTS.FIND_MATCH, () => this.handleFindMatch(socket));
    socket.on(SOCKET_EVENTS.CANCEL_MATCH, () => this.handleCancelMatch(socket));
    
    // === QUESTION TURN ===
    socket.on(SOCKET_EVENTS.SELECT_QUESTION, (data) => this.handleSelectQuestion(socket, data));
    socket.on(SOCKET_EVENTS.REFRESH_QUESTIONS, () => this.handleRefreshQuestions(socket));
    
    // === RESPONSE TURN ===
    socket.on(SOCKET_EVENTS.GET_WORD_SUGGESTIONS, (data) => this.handleGetWordSuggestions(socket, data));
    socket.on(SOCKET_EVENTS.SUBMIT_RESPONSE, (data) => this.handleSubmitResponse(socket, data));
    
    // === REVEAL ===
    socket.on(SOCKET_EVENTS.VOTE_REVEAL, () => this.handleVoteReveal(socket, true));
    socket.on(SOCKET_EVENTS.CONTINUE_ANONYMOUS, () => this.handleVoteReveal(socket, false));
    
    // === PLAYGROUNDS ===
    socket.on(SOCKET_EVENTS.MUSIC_NOTE, (data) => this.handleMusicNote(socket, data));
    socket.on(SOCKET_EVENTS.TOGGLE_PLAYGROUND, (data) => this.handleTogglePlayground(socket, data));
    socket.on('music_control', (data) => this.handleMusicControl(socket, data));
    socket.on('playground_action', (data) => this.handlePlaygroundAction(socket, data));
    
    // === FREE CHAT ===
    socket.on(SOCKET_EVENTS.SEND_FREE_TEXT, (data) => this.handleSendFreeText(socket, data));
    
    // === CONVERSATION CONTROL ===
    socket.on(SOCKET_EVENTS.EXIT_CONVERSATION, () => this.handleExitConversation(socket));
    
    // === DISCONNECT ===
    socket.on('disconnect', (reason) => this.handleDisconnect(socket, reason));
  }

  // ===== CONNECTION & RECOVERY HANDLERS =====

  async handleRecoverSession(socket, { sessionId, timestamp }) {
    try {
      console.log(`🔄 Recovery request: ${sessionId} from socket ${socket.id}`);
      
      const recovery = await this.sessionRecovery.recoverSession(sessionId, timestamp);
      
      if (!recovery) {
        console.log(`❌ Recovery failed: Session not found`);
        socket.emit('session_recovery_failed');
        
        // Create new session instead
        await this.createNewSession(socket);
        return;
      }
      
      // Update socket connection
      await this.sessionRecovery.updateSocketConnection(sessionId, socket.id);
      
      // Store socket-session mapping
      socket.sessionId = sessionId;
      this.socketSessions.set(socket.id, sessionId);
      
      console.log(`✅ Session recovered: ${sessionId}`, {
        hasActiveMatch: !!recovery.activeMatch
      });
      
      // Send complete state to client
      socket.emit('session_restored', {
        session: recovery.session,
        activeMatch: recovery.activeMatch,
        timestamp: recovery.recoveryTimestamp
      });
      
      // If match restored, notify both users with full state
      if (recovery.activeMatch) {
        await this.syncMatchState(recovery.activeMatch);
        
        // Notify partner of reconnection
        const partnerNotification = await this.sessionRecovery.handlePartnerReconnection(
          recovery.activeMatch.matchId,
          sessionId
        );
        
        if (partnerNotification) {
          await this.notifyPartnerReconnected(
            partnerNotification.partnerSessionId,
            partnerNotification.reconnectedUser
          );
        }
      }
      
    } catch (error) {
      console.error('Session recovery error:', error);
      socket.emit('error', { message: 'Recovery failed' });
      await this.createNewSession(socket);
    }
  }

  async handleSyncState(socket, { sessionId }) {
    try {
      const session = await this.redis.getSession(sessionId);
      if (!session) {
        console.log(`⚠️ Sync failed: Session not found ${sessionId}`);
        socket.emit('error', { message: 'Session not found' });
        return;
      }
      
      let match = null;
      if (session.currentMatchId) {
        match = await this.redis.getMatch(session.currentMatchId);
        
        // Validate match is still valid
        if (match) {
          match = await this.sessionRecovery._validateMatchUsers(match);
        }
        
        // If match is invalid, clear it
        if (!match && session.currentMatchId) {
          session.currentMatchId = null;
          await this.redis.updateSession(sessionId, { currentMatchId: null });
        }
      }
      
      socket.emit('state_synced', {
        session,
        match,
        timestamp: Date.now()
      });
      
      // If match exists, sync full state
      if (match) {
        await this.syncMatchState(match);
      }
      
      console.log(`🔄 State synced for: ${sessionId}`);
      
    } catch (error) {
      console.error('Sync state error:', error);
      socket.emit('error', { message: 'State sync failed' });
    }
  }

  async handleGracefulDisconnect(socket, { reason }) {
    const sessionId = socket.sessionId;
    if (!sessionId) return;
    
    console.log(`👋 Graceful disconnect: ${socket.id} - ${reason}`);
    
    try {
      const result = await this.sessionRecovery.handleGracefulDisconnect(sessionId, reason);
      
      await this.redis.incrementMetric('graceful_disconnects');
      
      // Notify partner
      if (result.notifyPartner && result.partnerSessionId) {
        await this.notifyPartnerDisconnected(
          result.partnerSessionId,
          'Your partner disconnected temporarily',
          true
        );
      }
      
    } catch (error) {
      console.error('Graceful disconnect error:', error);
    }
  }

  async createNewSession(socket) {
    const sessionId = uuidv4();
    const pseudoName = this.generatePseudoName();
    
    const session = {
      sessionId,
      socketId: socket.id,
      pseudoName,
      tier: 'FREE',
      userId: null,
      currentMatchId: null,
      connectedAt: Date.now(),
      lastActivity: Date.now()
    };

    await this.redis.createSession(sessionId, session);
    await this.redis.addActiveConnection(socket.id, sessionId);
    
    socket.sessionId = sessionId;
    this.socketSessions.set(socket.id, sessionId);
    
    socket.emit('session_created', {
      sessionId,
      pseudoName,
      tier: 'FREE'
    });

    console.log(`✅ New session created: ${sessionId}`);
  }

  // ===== MATCHMAKING HANDLERS =====

  async handleFindMatch(socket) {
    try {
      const session = await this.getSessionFromSocket(socket);
      if (!session) return;

      // Check if already in a match
      if (session.currentMatchId) {
        const match = await this.redis.getMatch(session.currentMatchId);
        if (match) {
          socket.emit(SOCKET_EVENTS.ERROR, { message: 'Already in a match' });
          return;
        }
      }

      // Add to queue
      const queueInfo = await this.matchmaking.addToQueue(socket.sessionId);
      socket.emit('queue_joined', queueInfo);
      
    } catch (error) {
      console.error('Find match error:', error);
      socket.emit(SOCKET_EVENTS.ERROR, { message: error.message });
    }
  }

  async handleCancelMatch(socket) {
    try {
      await this.matchmaking.removeFromQueue(socket.sessionId);
      socket.emit('queue_left');
    } catch (error) {
      console.error('Cancel match error:', error);
    }
  }

  // ===== QUESTION TURN HANDLERS =====

  async handleSelectQuestion(socket, { questionId }) {
    try {
      const session = await this.getSessionFromSocket(socket);
      if (!session || !session.currentMatchId) {
        socket.emit(SOCKET_EVENTS.ERROR, { message: 'Not in a match' });
        return;
      }

      const match = await this.redis.getMatch(session.currentMatchId);
      const userIndex = match.users.findIndex(u => u.sessionId === socket.sessionId);

      const { match: updatedMatch } = await this.conversation.completeQuestionTurn(
        session.currentMatchId,
        userIndex,
        questionId
      );

      // Sync state to both users
      await this.syncMatchState(updatedMatch);
      
    } catch (error) {
      console.error('Select question error:', error);
      socket.emit(SOCKET_EVENTS.ERROR, { message: error.message });
    }
  }

  async handleRefreshQuestions(socket) {
    try {
      const session = await this.getSessionFromSocket(socket);
      if (!session || !session.currentMatchId) {
        socket.emit(SOCKET_EVENTS.ERROR, { message: 'Not in a match' });
        return;
      }

      const match = await this.redis.getMatch(session.currentMatchId);
      const userIndex = match.users.findIndex(u => u.sessionId === socket.sessionId);
      
      const tier = TIERS[session.tier];
      const refreshLimit = tier.features.questionRefreshes;
      
      match.refreshCount = match.refreshCount || {};
      match.refreshCount[userIndex] = (match.refreshCount[userIndex] || 0) + 1;
      
      if (match.refreshCount[userIndex] > refreshLimit) {
        socket.emit(SOCKET_EVENTS.ERROR, { message: 'Refresh limit reached' });
        return;
      }

      await this.redis.updateMatch(session.currentMatchId, match);

      const questions = this.question.recommendQuestions(match.turnCount);
      const refreshesLeft = refreshLimit - match.refreshCount[userIndex];

      socket.emit(SOCKET_EVENTS.QUESTIONS_REFRESHED, {
        questions,
        refreshesLeft
      });
      
    } catch (error) {
      console.error('Refresh questions error:', error);
      socket.emit(SOCKET_EVENTS.ERROR, { message: error.message });
    }
  }

  // ===== RESPONSE TURN HANDLERS =====

  async handleGetWordSuggestions(socket, { prefix }) {
    try {
      const suggestions = this.word.getSuggestions(prefix);
      socket.emit(SOCKET_EVENTS.WORD_SUGGESTIONS, { prefix, suggestions });
    } catch (error) {
      console.error('Get word suggestions error:', error);
    }
  }

  async handleSubmitResponse(socket, { text }) {
    try {
      const session = await this.getSessionFromSocket(socket);
      if (!session || !session.currentMatchId) {
        socket.emit(SOCKET_EVENTS.ERROR, { message: 'Not in a match' });
        return;
      }

      const match = await this.redis.getMatch(session.currentMatchId);
      const userIndex = match.users.findIndex(u => u.sessionId === socket.sessionId);

      const { match: updatedMatch } = await this.conversation.completeResponseTurn(
        session.currentMatchId,
        userIndex,
        text
      );

      // Sync state to both users
      await this.syncMatchState(updatedMatch);
      
    } catch (error) {
      console.error('Submit response error:', error);
      socket.emit(SOCKET_EVENTS.ERROR, { message: error.message });
    }
  }

  // ===== REVEAL HANDLERS =====

  async handleVoteReveal(socket, vote) {
    try {
      const session = await this.getSessionFromSocket(socket);
      if (!session || !session.currentMatchId) {
        socket.emit(SOCKET_EVENTS.ERROR, { message: 'Not in a match' });
        return;
      }

      const match = await this.redis.getMatch(session.currentMatchId);
      const userIndex = match.users.findIndex(u => u.sessionId === socket.sessionId);

      const result = await this.conversation.voteReveal(
        session.currentMatchId,
        userIndex,
        vote
      );

      if (result.revealed) {
        await this.notifyReveal(result.match);
      } else if (result.waiting) {
        socket.emit(SOCKET_EVENTS.WAITING_FOR_REVEAL);
      } else {
        await this.syncMatchState(result.match);
      }
      
    } catch (error) {
      console.error('Vote reveal error:', error);
      socket.emit(SOCKET_EVENTS.ERROR, { message: error.message });
    }
  }

  // ===== PLAYGROUND HANDLERS =====

  async handlePlaygroundAction(socket, payload) {
    const session = await this.getSessionFromSocket(socket);
    if (!session || !session.currentMatchId) return;

    const match = await this.redis.getMatch(session.currentMatchId);
    const userIndex = match.users.findIndex(u => u.sessionId === socket.sessionId);
    const otherUser = match.users.find(u => u.sessionId !== socket.sessionId);

    // Handle art sharing
    if (payload.type === 'share_art') {
      await this.conversation.submitArt(
        session.currentMatchId,
        userIndex,
        payload.data
      );

      // Sync conversation log to both users
      const updatedMatch = await this.redis.getMatch(session.currentMatchId);
      await this.syncConversationLog(updatedMatch);
      return;
    }

    // Forward other playground actions to partner
    const otherSocketId = await this.getSocketIdFromSession(otherUser.sessionId);
    if (otherSocketId) {
      this.io.to(otherSocketId).emit('playground_action', payload);
    }
  }

  async handleMusicNote(socket, data) {
    const session = await this.getSessionFromSocket(socket);
    if (!session || !session.currentMatchId) return;

    const match = await this.redis.getMatch(session.currentMatchId);
    const otherUser = match.users.find(u => u.sessionId !== socket.sessionId);
    const otherSocketId = await this.getSocketIdFromSession(otherUser.sessionId);

    if (otherSocketId) {
      this.io.to(otherSocketId).emit(SOCKET_EVENTS.MUSIC_NOTE, data);
    }
  }

  async handleMusicControl(socket, data) {
    const session = await this.getSessionFromSocket(socket);
    if (!session) return;
    
    const match = await this.redis.getMatch(session.currentMatchId);
    if (!match) return;
    
    const otherUser = match.users.find(u => u.sessionId !== socket.sessionId);
    const otherSocketId = await this.getSocketIdFromSession(otherUser.sessionId);
    
    if (otherSocketId) {
      this.io.to(otherSocketId).emit('music_control', data);
    }
  }

  async handleTogglePlayground(socket, { isOpen, gameType }) {
    const session = await this.getSessionFromSocket(socket);
    if (!session || !session.currentMatchId) return;

    const match = await this.redis.getMatch(session.currentMatchId);
    const otherUser = match.users.find(u => u.sessionId !== socket.sessionId);
    const otherSocketId = await this.getSocketIdFromSession(otherUser.sessionId);

    if (otherSocketId) {
      this.io.to(otherSocketId).emit(SOCKET_EVENTS.TOGGLE_PLAYGROUND, { isOpen, gameType });
    }
  }

  // ===== FREE CHAT HANDLERS =====

  async handleSendFreeText(socket, { text }) {
    try {
      const session = await this.getSessionFromSocket(socket);
      if (!session || !session.currentMatchId) {
        socket.emit(SOCKET_EVENTS.ERROR, { message: 'Not in a match' });
        return;
      }

      const match = await this.redis.getMatch(session.currentMatchId);
      const userIndex = match.users.findIndex(u => u.sessionId === socket.sessionId);

      await this.conversation.sendFreeTextMessage(
        session.currentMatchId,
        userIndex,
        text
      );

      // Sync conversation log to both users
      const updatedMatch = await this.redis.getMatch(session.currentMatchId);
      await this.syncConversationLog(updatedMatch);
      
    } catch (error) {
      console.error('Send free text error:', error);
      socket.emit(SOCKET_EVENTS.ERROR, { message: error.message });
    }
  }

  // ===== CONVERSATION CONTROL =====

  async handleExitConversation(socket) {
    try {
      const session = await this.getSessionFromSocket(socket);
      if (!session || !session.currentMatchId) return;

      const match = await this.redis.getMatch(session.currentMatchId);
      if (!match) return;

      const userIndex = match.users.findIndex(u => u.sessionId === socket.sessionId);
      const otherUserIndex = (userIndex + 1) % 2;

      await this.conversation.endConversation(session.currentMatchId, 'user_exit');

      // Notify other user
      const otherSocketId = await this.getSocketIdFromSession(
        match.users[otherUserIndex].sessionId
      );
      
      if (otherSocketId) {
        this.io.to(otherSocketId).emit(SOCKET_EVENTS.PARTNER_EXITED);
      }

      // Clear match from session
      await this.redis.updateSession(socket.sessionId, { currentMatchId: null });
      
      socket.emit(SOCKET_EVENTS.MATCH_ENDED, { reason: 'you_exited' });
      
    } catch (error) {
      console.error('Exit conversation error:', error);
    }
  }

  // ===== DISCONNECT HANDLING =====

  async handleDisconnect(socket, reason) {
    console.log(`🔌 Client disconnected: ${socket.id} - ${reason}`);
    
    try {
      const sessionId = socket.sessionId;
      if (!sessionId) return;
      
      const session = await this.redis.getSession(sessionId);
      if (!session) return;
      
      // Remove from queue if waiting
      await this.matchmaking.removeFromQueue(sessionId);
      
      // Handle based on whether it was graceful
      const isGraceful = session.gracefulDisconnect;
      
      let partnerNotification = null;
      
      if (!isGraceful) {
        // Ungraceful disconnect
        partnerNotification = await this.sessionRecovery.handleUngracefulDisconnect(sessionId);
      }
      
      // Notify partner if in a match
      if (partnerNotification && partnerNotification.notifyPartner) {
        await this.notifyPartnerDisconnected(
          partnerNotification.partnerSessionId,
          'Your partner disconnected',
          partnerNotification.isGraceful
        );
      }
      
      // Clean up connection tracking
      await this.redis.removeActiveConnection(socket.id);
      this.socketSessions.delete(socket.id);
      
      console.log(`✅ Cleaned up disconnect for: ${sessionId}`, {
        graceful: isGraceful
      });
      
    } catch (error) {
      console.error('Disconnect error:', error);
    }
  }

  // ===== STATE SYNCHRONIZATION HELPERS =====

  /**
   * Sync complete match state to both users
   */
  async syncMatchState(match) {
    for (let i = 0; i < match.users.length; i++) {
      const socketId = await this.getSocketIdFromSession(match.users[i].sessionId);
      if (!socketId) continue;

      await this.sendMatchState(socketId, match, i);
    }
  }

  /**
   * Send match state to a specific user
   */
  async sendMatchState(socketId, match, userIndex) {
    const isMyTurn = match.currentTurn === userIndex;

    // Send turn-specific state
    if (match.currentPhase === 'reveal_prompt') {
      this.io.to(socketId).emit(SOCKET_EVENTS.REVEAL_AVAILABLE);
    } else if (isMyTurn && match.currentPhase === 'question') {
      const questions = this.question.recommendQuestions(match.turnCount);
      const tier = TIERS[match.users[userIndex].tier];
      const refreshLimit = tier.features.questionRefreshes;
      const refreshCount = match.refreshCount?.[userIndex] || 0;
      
      this.io.to(socketId).emit(SOCKET_EVENTS.YOUR_TURN_QUESTION, {
        questions,
        refreshesLeft: refreshLimit - refreshCount
      });
    } else if (!isMyTurn && match.currentPhase === 'question') {
      this.io.to(socketId).emit(SOCKET_EVENTS.WAIT_FOR_QUESTION);
    } else if (!isMyTurn && match.currentPhase === 'response') {
      const lastQuestion = match.conversationLog[match.conversationLog.length - 1];
      this.io.to(socketId).emit(SOCKET_EVENTS.YOUR_TURN_RESPONSE, {
        questionText: lastQuestion.text
      });
    } else if (isMyTurn && match.currentPhase === 'response') {
      this.io.to(socketId).emit(SOCKET_EVENTS.WAIT_FOR_RESPONSE);
    }

    // Always send conversation log
    this.io.to(socketId).emit('conversation_update', {
      log: match.conversationLog,
      turnCount: match.turnCount,
      currentPhase: match.currentPhase,
      state: match.state,
      revealVotes: match.revealVotes
    });
  }

  /**
   * Sync only conversation log
   */
  async syncConversationLog(match) {
    for (const user of match.users) {
      const socketId = await this.getSocketIdFromSession(user.sessionId);
      if (socketId) {
        this.io.to(socketId).emit('conversation_update', {
          log: match.conversationLog,
          turnCount: match.turnCount
        });
      }
    }
  }

  /**
   * Notify both users of match creation
   */
  async notifyMatchCreated(match) {
    const [user1, user2] = match.users;
    
    const socket1 = await this.getSocketIdFromSession(user1.sessionId);
    const socket2 = await this.getSocketIdFromSession(user2.sessionId);

    if (!socket1 || !socket2) {
      console.error('Cannot notify match - socket not found');
      return;
    }

    this.io.to(socket1).emit(SOCKET_EVENTS.MATCH_FOUND, {
      matchId: match.matchId,
      yourTurn: match.currentTurn === 0,
      partnerPseudoName: user2.pseudoName,
      yourIndex: 0
    });

    this.io.to(socket2).emit(SOCKET_EVENTS.MATCH_FOUND, {
      matchId: match.matchId,
      yourTurn: match.currentTurn === 1,
      partnerPseudoName: user1.pseudoName,
      yourIndex: 1
    });

    // Send initial state to both
    await this.syncMatchState(match);
  }

  /**
   * Notify both users of reveal
   */
  async notifyReveal(match) {
    for (let i = 0; i < match.users.length; i++) {
      const socketId = await this.getSocketIdFromSession(match.users[i].sessionId);
      if (!socketId) continue;

      const otherIndex = (i + 1) % 2;

      this.io.to(socketId).emit(SOCKET_EVENTS.REVEALED, {
        yourName: match.users[i].pseudoName,
        theirName: match.users[otherIndex].pseudoName
      });
    }
  }

  /**
   * Notify partner of reconnection
   */
  async notifyPartnerReconnected(partnerSessionId, reconnectedUserName) {
    const socketId = await this.getSocketIdFromSession(partnerSessionId);
    
    if (socketId) {
      this.io.to(socketId).emit('partner_reconnected', {
        message: 'Your partner reconnected!',
        partnerName: reconnectedUserName
      });
      
      console.log(`✅ Notified partner of reconnection: ${partnerSessionId}`);
    }
  }

  /**
   * Notify partner of disconnection
   */
  async notifyPartnerDisconnected(partnerSessionId, message, isGraceful) {
    const socketId = await this.getSocketIdFromSession(partnerSessionId);
    
    if (socketId) {
      this.io.to(socketId).emit('partner_disconnected', {
        message,
        graceful: isGraceful
      });
      
      console.log(`⚠️ Notified partner of disconnection: ${partnerSessionId}`);
    }
  }

  // ===== UTILITY METHODS =====

  async getSessionFromSocket(socket) {
    if (!socket.sessionId) {
      socket.emit(SOCKET_EVENTS.ERROR, { message: 'No session found' });
      return null;
    }
    
    const session = await this.redis.getSession(socket.sessionId);
    if (!session) {
      socket.emit(SOCKET_EVENTS.ERROR, { message: 'Session expired' });
      return null;
    }
    
    return session;
  }

  async getSocketIdFromSession(sessionId) {
    const session = await this.redis.getSession(sessionId);
    return session ? session.socketId : null;
  }

  generatePseudoName() {
    const adjectives = ['Crystal', 'Neon', 'Cosmic', 'Shadow', 'Velvet', 'Thunder', 'Mystic', 'Silver', 'Golden', 'Azure'];
    const nouns = ['Phoenix', 'Dragon', 'Wolf', 'Tiger', 'Eagle', 'Falcon', 'Panther', 'Lion', 'Bear', 'Fox'];
    const number = Math.floor(Math.random() * 100);
    
    const adj = adjectives[Math.floor(Math.random() * adjectives.length)];
    const noun = nouns[Math.floor(Math.random() * nouns.length)];
    
    return `${adj}${noun}${number}`;
  }

  setMatchmakingCallback() {
    this.matchmaking.onMatchCreated = (match) => {
      this.notifyMatchCreated(match);
    };
  }
}

module.exports = SocketHandler;