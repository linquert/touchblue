/**
 * Enhanced Session Recovery Service
 * Comprehensive state management and recovery
 */

const { MATCH_STATES, TURN_PHASES } = require('../../shared/constants');

class SessionRecoveryService {
  constructor(redisService, dbService) {
    this.redis = redisService;
    this.db = dbService;
    
    // Track active recovery operations to prevent duplicates
    this.activeRecoveries = new Map();
    
    // Cleanup job interval
    this.cleanupInterval = null;
    this.startCleanupJob();
  }

  /**
   * MAIN RECOVERY ENTRY POINT
   * Handles all recovery logic with proper state validation
   */
  async recoverSession(sessionId, clientTimestamp) {
    // Prevent duplicate recovery attempts
    if (this.activeRecoveries.has(sessionId)) {
      console.log(`⚠️ Recovery already in progress for: ${sessionId}`);
      return this.activeRecoveries.get(sessionId);
    }

    const recoveryPromise = this._performRecovery(sessionId, clientTimestamp);
    this.activeRecoveries.set(sessionId, recoveryPromise);

    try {
      const result = await recoveryPromise;
      return result;
    } finally {
      this.activeRecoveries.delete(sessionId);
    }
  }

  async _performRecovery(sessionId, clientTimestamp) {
    console.log(`🔄 Starting recovery for session: ${sessionId}`);
    
    // Step 1: Check Redis for session
    let session = await this.redis.getSession(sessionId);
    
    // Step 2: If not in Redis but registered user, recreate from DB
    if (!session && sessionId.startsWith('user_')) {
      session = await this._recreateRegisteredSession(sessionId);
    }
    
    if (!session) {
      console.log(`❌ Session not found and cannot be recreated: ${sessionId}`);
      await this.redis.incrementMetric('session_recoveries_failed');
      return null;
    }

    // Step 3: Validate and clean session data
    session = await this._validateSession(session);
    
    // Step 4: Check for active match
    let activeMatch = null;
    if (session.currentMatchId) {
      activeMatch = await this._recoverMatch(session.currentMatchId, sessionId);
      
      // If match recovery failed, clear the reference
      if (!activeMatch) {
        session.currentMatchId = null;
        await this.redis.updateSession(sessionId, { currentMatchId: null });
      }
    }

    // Step 5: Track metrics
    await this.redis.incrementMetric('session_recoveries_success');
    if (activeMatch) {
      await this.redis.incrementMetric('match_restorations');
    }

    console.log(`✅ Session recovered: ${sessionId}`, {
      hasActiveMatch: !!activeMatch,
      matchId: activeMatch?.matchId
    });

    return {
      session,
      activeMatch,
      recoveryTimestamp: Date.now()
    };
  }

  /**
   * MATCH RECOVERY
   * Validates match state and ensures both users are properly connected
   */
  async _recoverMatch(matchId, recoveringSessionId) {
    console.log(`🔄 Recovering match: ${matchId}`);
    
    const match = await this.redis.getMatch(matchId);
    
    if (!match) {
      console.log(`❌ Match not found in Redis: ${matchId}`);
      return null;
    }

    // Validate match hasn't ended
    if (match.state === MATCH_STATES.ENDED) {
      console.log(`⚠️ Match already ended: ${matchId}`);
      await this._cleanupEndedMatch(match);
      return null;
    }

    // Check if match has expired
    if (this._isMatchExpired(match)) {
      console.log(`⚠️ Match expired: ${matchId}`);
      await this._cleanupExpiredMatch(match);
      return null;
    }

    // Validate both users still have valid sessions
    const validatedMatch = await this._validateMatchUsers(match);
    if (!validatedMatch) {
      return null;
    }

    // Ensure conversation log is complete
    match.conversationLog = match.conversationLog || [];

    // Update last activity
    match.lastActivity = Date.now();
    await this.redis.updateMatch(matchId, match);

    return match;
  }

  /**
   * VALIDATE MATCH USERS
   * Ensures both users in a match have valid sessions
   */
  async _validateMatchUsers(match) {
    const userChecks = await Promise.all(
      match.users.map(async (user) => {
        const session = await this.redis.getSession(user.sessionId);
        return {
          sessionId: user.sessionId,
          exists: !!session,
          session
        };
      })
    );

    const bothValid = userChecks.every(check => check.exists);

    if (!bothValid) {
      const invalidUsers = userChecks.filter(c => !c.exists);
      console.log(`⚠️ Match has invalid users:`, invalidUsers.map(u => u.sessionId));
      
      // End match if any user is invalid
      await this._cleanupExpiredMatch(match);
      return null;
    }

    return match;
  }

  /**
   * VALIDATE SESSION
   * Ensures session data is consistent and up-to-date
   */
  async _validateSession(session) {
    // Ensure all required fields exist
    const validated = {
      sessionId: session.sessionId,
      socketId: session.socketId || null,
      pseudoName: session.pseudoName,
      tier: session.tier || 'FREE',
      userId: session.userId || null,
      currentMatchId: session.currentMatchId || null,
      connectedAt: session.connectedAt || Date.now(),
      lastActivity: Date.now()
    };

    // Update Redis with validated data
    await this.redis.updateSession(session.sessionId, validated);

    return validated;
  }

  /**
   * RECREATE REGISTERED USER SESSION
   */
  async _recreateRegisteredSession(sessionId) {
    const userId = sessionId.replace('user_', '');
    const user = await this.db.getUserById(userId);
    
    if (!user) {
      return null;
    }

    console.log(`🔄 Recreating session from user: ${user.id}`);
    
    const session = {
      sessionId,
      socketId: null,
      pseudoName: user.pseudo_name,
      tier: user.tier,
      userId: user.id,
      currentMatchId: null,
      connectedAt: Date.now(),
      lastActivity: Date.now()
    };
    
    // Save to Redis with extended TTL for registered users
    const TTL = 24 * 60 * 60; // 24 hours
    await this.redis.client.setEx(
      `session:${sessionId}`,
      TTL,
      JSON.stringify(session)
    );
    
    return session;
  }

  /**
   * UPDATE SOCKET CONNECTION
   * Called when a socket reconnects
   */
  async updateSocketConnection(sessionId, newSocketId) {
    const session = await this.redis.getSession(sessionId);
    if (!session) {
      return null;
    }

    // Update socket ID
    session.socketId = newSocketId;
    session.lastActivity = Date.now();
    
    // Clear graceful disconnect flag if set
    delete session.gracefulDisconnect;
    delete session.disconnectReason;
    delete session.disconnectTime;

    await this.redis.updateSession(sessionId, session);
    await this.redis.addActiveConnection(newSocketId, sessionId);

    return session;
  }

  /**
   * HANDLE GRACEFUL DISCONNECT
   * User is leaving temporarily (page refresh, etc)
   */
  async handleGracefulDisconnect(sessionId, reason) {
    console.log(`👋 Graceful disconnect: ${sessionId} - ${reason}`);
    
    const session = await this.redis.getSession(sessionId);
    if (!session) {
      return { notifyPartner: false };
    }
    
    // Mark as graceful disconnect
    session.gracefulDisconnect = true;
    session.disconnectReason = reason;
    session.disconnectTime = Date.now();
    session.socketId = null; // Clear socket but keep session
    
    await this.redis.updateSession(sessionId, session);
    
    // Notify partner if in a match
    if (session.currentMatchId) {
      const match = await this.redis.getMatch(session.currentMatchId);
      if (match) {
        const userIndex = match.users.findIndex(u => u.sessionId === sessionId);
        const partnerIndex = (userIndex + 1) % 2;
        
        // Update match with disconnect info
        match.lastActivity = Date.now();
        match.userDisconnected = userIndex;
        await this.redis.updateMatch(session.currentMatchId, match);
        
        return {
          notifyPartner: true,
          partnerSessionId: match.users[partnerIndex].sessionId,
          isGraceful: true
        };
      }
    }
    
    return { notifyPartner: false };
  }

  /**
   * HANDLE UNGRACEFUL DISCONNECT
   * Connection lost unexpectedly
   */
  async handleUngracefulDisconnect(sessionId) {
    console.log(`💀 Ungraceful disconnect: ${sessionId}`);
    
    const session = await this.redis.getSession(sessionId);
    if (!session) {
      return { notifyPartner: false };
    }

    // Don't immediately end match - give time to reconnect
    session.socketId = null;
    session.lastActivity = Date.now();
    session.ungracefulDisconnect = true;
    session.disconnectTime = Date.now();
    
    await this.redis.updateSession(sessionId, session);

    // Notify partner but don't end match yet
    if (session.currentMatchId) {
      const match = await this.redis.getMatch(session.currentMatchId);
      if (match) {
        const userIndex = match.users.findIndex(u => u.sessionId === sessionId);
        const partnerIndex = (userIndex + 1) % 2;
        
        match.lastActivity = Date.now();
        match.userDisconnected = userIndex;
        await this.redis.updateMatch(session.currentMatchId, match);
        
        return {
          notifyPartner: true,
          partnerSessionId: match.users[partnerIndex].sessionId,
          isGraceful: false
        };
      }
    }
    
    return { notifyPartner: false };
  }

  /**
   * PARTNER RECONNECTED NOTIFICATION
   */
  async handlePartnerReconnection(matchId, reconnectedSessionId) {
    const match = await this.redis.getMatch(matchId);
    if (!match) {
      return null;
    }

    const reconnectedIndex = match.users.findIndex(
      u => u.sessionId === reconnectedSessionId
    );
    
    if (reconnectedIndex === -1) {
      return null;
    }

    // Clear disconnect marker
    delete match.userDisconnected;
    match.lastActivity = Date.now();
    await this.redis.updateMatch(matchId, match);

    const partnerIndex = (reconnectedIndex + 1) % 2;
    
    return {
      partnerSessionId: match.users[partnerIndex].sessionId,
      reconnectedUser: match.users[reconnectedIndex].pseudoName
    };
  }

  /**
   * CHECK IF MATCH IS EXPIRED
   */
  _isMatchExpired(match) {
    const MATCH_EXPIRY = 30 * 60 * 1000; // 30 minutes
    const age = Date.now() - (match.lastActivity || match.createdAt);
    return age > MATCH_EXPIRY;
  }

  /**
   * CLEANUP EXPIRED MATCH
   */
  async _cleanupExpiredMatch(match) {
    console.log(`🧹 Cleaning up expired match: ${match.matchId}`);
    
    try {
      // End in database if users are registered
      if (match.users[0].userId && match.users[1].userId) {
        await this.db.endConversation(match.matchId, match.turnCount);
      }
      
      // Clear from both users' sessions
      for (const user of match.users) {
        await this.redis.updateSession(user.sessionId, { 
          currentMatchId: null 
        });
      }
      
      // Remove from Redis
      await this.redis.deleteMatch(match.matchId);
      
    } catch (error) {
      console.error('Error cleaning up expired match:', error);
    }
  }

  /**
   * CLEANUP ENDED MATCH
   */
  async _cleanupEndedMatch(match) {
    console.log(`🧹 Cleaning up ended match: ${match.matchId}`);
    
    try {
      // Clear from users' sessions
      for (const user of match.users) {
        await this.redis.updateSession(user.sessionId, { 
          currentMatchId: null 
        });
      }
      
      // Keep in Redis briefly for final messages, then delete
      setTimeout(async () => {
        await this.redis.deleteMatch(match.matchId);
      }, 60000); // 1 minute
      
    } catch (error) {
      console.error('Error cleaning up ended match:', error);
    }
  }

  /**
   * BACKGROUND CLEANUP JOB
   * Runs periodically to clean up abandoned sessions and matches
   */
  startCleanupJob() {
    // Run every 5 minutes
    this.cleanupInterval = setInterval(async () => {
      await this._runCleanup();
    }, 5 * 60 * 1000);
    
    console.log('✅ Cleanup job started');
  }

  async _runCleanup() {
    console.log('🧹 Running cleanup job...');
    
    const ABANDON_THRESHOLD = 10 * 60 * 1000; // 10 minutes
    let cleanedSessions = 0;
    let cleanedMatches = 0;
    
    try {
      // Get all active connections
      const connections = await this.redis.client.hGetAll('active_connections');
      
      for (const [socketId, sessionId] of Object.entries(connections)) {
        const session = await this.redis.getSession(sessionId);
        
        if (!session) {
          // Session doesn't exist, remove connection
          await this.redis.removeActiveConnection(socketId);
          cleanedSessions++;
          continue;
        }
        
        // Check if disconnected and threshold passed
        const disconnectTime = session.disconnectTime || session.lastActivity;
        if (disconnectTime && Date.now() - disconnectTime > ABANDON_THRESHOLD) {
          
          // If in a match, end it
          if (session.currentMatchId) {
            const match = await this.redis.getMatch(session.currentMatchId);
            if (match) {
              await this._cleanupExpiredMatch(match);
              cleanedMatches++;
            }
          }
          
          // Remove session
          await this.redis.deleteSession(sessionId);
          await this.redis.removeActiveConnection(socketId);
          cleanedSessions++;
        }
      }
      
      console.log(`✅ Cleanup complete: ${cleanedSessions} sessions, ${cleanedMatches} matches`);
      
    } catch (error) {
      console.error('Cleanup job error:', error);
    }
  }

  /**
   * GET RECOVERY STATISTICS
   */
  async getRecoveryStats(date = null) {
    const today = date || new Date().toISOString().split('T')[0];
    
    return {
      successfulRecoveries: await this.redis.getMetric('session_recoveries_success', today),
      failedRecoveries: await this.redis.getMetric('session_recoveries_failed', today),
      matchRestorations: await this.redis.getMetric('match_restorations', today),
      gracefulDisconnects: await this.redis.getMetric('graceful_disconnects', today)
    };
  }

  /**
   * SHUTDOWN
   */
  destroy() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
  }
}

module.exports = SessionRecoveryService;