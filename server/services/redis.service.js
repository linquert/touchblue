/**
 * Redis Service for Ephemeral State Management
 * Handles sessions, matches, queue, and real-time state
 */

const redis = require('redis');
const { TIMEOUTS } = require('../../shared/constants');

class RedisService {
  constructor(config = {}) {
    this.client = redis.createClient({
      host: config.host || 'localhost',
      port: config.port || 6379,
      password: config.password || undefined
    });

    this.client.on('error', (err) => {
      console.error('Redis Client Error:', err);
    });

    this.connected = false;
  }

  async connect() {
    if (!this.connected) {
      await this.client.connect();
      this.connected = true;
      console.log('✅ Redis connected');
    }
  }

  async disconnect() {
    if (this.connected) {
      await this.client.quit();
      this.connected = false;
    }
  }

  // Session management
  async createSession(sessionId, data) {
    const key = `session:${sessionId}`;
    await this.client.setEx(
      key,
      TIMEOUTS.SESSION_TTL_SECONDS,
      JSON.stringify(data)
    );
    return data;
  }

  async getSession(sessionId) {
    const key = `session:${sessionId}`;
    const data = await this.client.get(key);
    return data ? JSON.parse(data) : null;
  }

  async updateSession(sessionId, updates) {
    const session = await this.getSession(sessionId);
    if (!session) return null;
    
    const updated = { ...session, ...updates };
    await this.createSession(sessionId, updated);
    return updated;
  }

  async deleteSession(sessionId) {
    const key = `session:${sessionId}`;
    await this.client.del(key);
  }

  // Matchmaking queue
  async addToQueue(sessionId) {
    const timestamp = Date.now();
    await this.client.zAdd('matchmaking_queue', {
      score: timestamp,
      value: sessionId
    });
  }

  async removeFromQueue(sessionId) {
    await this.client.zRem('matchmaking_queue', sessionId);
  }

  async getQueueSize() {
    return await this.client.zCard('matchmaking_queue');
  }

  async popFromQueue() {
    const members = await this.client.zRange('matchmaking_queue', 0, 0);
    if (members.length > 0) {
      await this.client.zRem('matchmaking_queue', members[0]);
      return members[0];
    }
    return null;
  }

  // Match management
  async createMatch(matchId, matchData) {
    const key = `match:${matchId}`;
    await this.client.setEx(
      key,
      TIMEOUTS.MATCH_TTL_SECONDS,
      JSON.stringify(matchData)
    );
    return matchData;
  }

  async getMatch(matchId) {
    const key = `match:${matchId}`;
    const data = await this.client.get(key);
    return data ? JSON.parse(data) : null;
  }

  async updateMatch(matchId, updates) {
    const match = await this.getMatch(matchId);
    if (!match) return null;
    
    const updated = { ...match, ...updates };
    await this.createMatch(matchId, updated);
    return updated;
  }

  async deleteMatch(matchId) {
    const key = `match:${matchId}`;
    await this.client.del(key);
  }

  async addToMatchLog(matchId, entry) {
    const match = await this.getMatch(matchId);
    if (!match) return null;
    
    match.conversationLog = match.conversationLog || [];
    match.conversationLog.push(entry);
    
    await this.createMatch(matchId, match);
    return match;
  }

  // Timer management
  async setTimer(timerId, timeoutMs) {
    const key = `timer:${timerId}`;
    await this.client.setEx(key, Math.ceil(timeoutMs / 1000), 'active');
  }

  async getTimer(timerId) {
    const key = `timer:${timerId}`;
    return await this.client.get(key);
  }

  async deleteTimer(timerId) {
    const key = `timer:${timerId}`;
    await this.client.del(key);
  }

  // Active connections tracking
  async addActiveConnection(socketId, sessionId) {
    const key = `active_connections`;
    await this.client.hSet(key, socketId, sessionId);
  }

  async removeActiveConnection(socketId) {
    const key = `active_connections`;
    await this.client.hDel(key, socketId);
  }

  async getActiveConnectionCount() {
    const key = `active_connections`;
    return await this.client.hLen(key);
  }

  // Stats and metrics
  async incrementMetric(metricName) {
    const key = `metric:${metricName}`;
    const today = new Date().toISOString().split('T')[0];
    await this.client.hIncrBy(key, today, 1);
  }

  async getMetric(metricName, date) {
    const key = `metric:${metricName}`;
    const dateStr = date || new Date().toISOString().split('T')[0];
    const value = await this.client.hGet(key, dateStr);
    return parseInt(value || '0', 10);
  }
}

module.exports = RedisService;