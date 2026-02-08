/**
 * Database Schema and Initialization
 * SQLite database for persistent storage
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

class DatabaseService {
  constructor(dbPath) {
    // Ensure data directory exists
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.initializeSchema();
  }

  initializeSchema() {
    // Users table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        google_id TEXT UNIQUE,
        email TEXT UNIQUE,
        pseudo_name TEXT NOT NULL,
        username TEXT UNIQUE,
        tier TEXT DEFAULT 'FREE',
        college_verified INTEGER DEFAULT 0,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        last_login_at INTEGER
      );
      
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
      CREATE INDEX IF NOT EXISTS idx_users_tier ON users(tier);
    `);

    // Questions table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS questions (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        category TEXT NOT NULL,
        usage_count INTEGER DEFAULT 0,
        parent_id TEXT,
        is_premium INTEGER DEFAULT 0,
        created_by TEXT,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        FOREIGN KEY (created_by) REFERENCES users(id)
      );
      
      CREATE INDEX IF NOT EXISTS idx_questions_category ON questions(category);
      CREATE INDEX IF NOT EXISTS idx_questions_usage ON questions(usage_count DESC);
      CREATE INDEX IF NOT EXISTS idx_questions_premium ON questions(is_premium);
    `);

    // Words table (for dictionary)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS words (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        word TEXT UNIQUE NOT NULL,
        frequency_rank INTEGER,
        length INTEGER,
        created_at INTEGER DEFAULT (strftime('%s', 'now'))
      );
      
      CREATE INDEX IF NOT EXISTS idx_words_word ON words(word COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_words_length ON words(length);
    `);

    // Word suggestions (pre-computed)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS word_suggestions (
        prefix TEXT PRIMARY KEY,
        suggestions TEXT NOT NULL
      );
    `);

    // Shared assets
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS shared_assets (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        asset_url TEXT NOT NULL,
        thumbnail_url TEXT,
        tags TEXT,
        is_public INTEGER DEFAULT 0,
        usage_count INTEGER DEFAULT 0,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        FOREIGN KEY (user_id) REFERENCES users(id)
      );
      
      CREATE INDEX IF NOT EXISTS idx_assets_public ON shared_assets(is_public);
      CREATE INDEX IF NOT EXISTS idx_assets_usage ON shared_assets(usage_count DESC);
      CREATE INDEX IF NOT EXISTS idx_assets_user ON shared_assets(user_id);
    `);

    // Conversations (persistent log)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        user1_id TEXT,
        user2_id TEXT,
        revealed INTEGER DEFAULT 0,
        turn_count INTEGER DEFAULT 0,
        started_at INTEGER DEFAULT (strftime('%s', 'now')),
        ended_at INTEGER,
        FOREIGN KEY (user1_id) REFERENCES users(id),
        FOREIGN KEY (user2_id) REFERENCES users(id)
      );
      
      CREATE INDEX IF NOT EXISTS idx_conversations_users ON conversations(user1_id, user2_id);
      CREATE INDEX IF NOT EXISTS idx_conversations_started ON conversations(started_at);
    `);

    // Conversation turns
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversation_turns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL,
        turn_number INTEGER NOT NULL,
        turn_type TEXT NOT NULL,
        user_index INTEGER NOT NULL,
        question_id TEXT,
        response_text TEXT,
        timestamp INTEGER DEFAULT (strftime('%s', 'now')),
        FOREIGN KEY (conversation_id) REFERENCES conversations(id),
        FOREIGN KEY (question_id) REFERENCES questions(id)
      );
      
      CREATE INDEX IF NOT EXISTS idx_turns_conversation ON conversation_turns(conversation_id);
    `);

    // User stats
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_stats (
        user_id TEXT PRIMARY KEY,
        total_conversations INTEGER DEFAULT 0,
        total_reveals INTEGER DEFAULT 0,
        total_questions_asked INTEGER DEFAULT 0,
        total_responses_sent INTEGER DEFAULT 0,
        longest_conversation INTEGER DEFAULT 0,
        matches_today INTEGER DEFAULT 0,
        last_match_date TEXT,
        FOREIGN KEY (user_id) REFERENCES users(id)
      );
    `);
  }

  // User operations
  createUser(id, email, pseudoName, tier = 'FREE') {
    const stmt = this.db.prepare(`
      INSERT INTO users (id, email, pseudo_name, tier)
      VALUES (?, ?, ?, ?)
    `);
    return stmt.run(id, email, pseudoName, tier);
  }

  getUserById(userId) {
    const stmt = this.db.prepare('SELECT * FROM users WHERE id = ?');
    return stmt.get(userId);
  }

  getUserByEmail(email) {
    const stmt = this.db.prepare('SELECT * FROM users WHERE email = ?');
    return stmt.get(email);
  }

  updateUserTier(userId, tier) {
    const stmt = this.db.prepare('UPDATE users SET tier = ? WHERE id = ?');
    return stmt.run(tier, userId);
  }

  // Question operations
  createQuestion(id, text, category, isPremium = false, createdBy = null) {
    const stmt = this.db.prepare(`
      INSERT INTO questions (id, text, category, is_premium, created_by)
      VALUES (?, ?, ?, ?, ?)
    `);
    return stmt.run(id, text, category, isPremium ? 1 : 0, createdBy);
  }

  getQuestionsByCategory(category, limit = 10) {
    const stmt = this.db.prepare(`
      SELECT * FROM questions 
      WHERE category = ? AND is_premium = 0
      ORDER BY RANDOM()
      LIMIT ?
    `);
    return stmt.all(category, limit);
  }

  getQuestionById(questionId) {
    const stmt = this.db.prepare('SELECT * FROM questions WHERE id = ?');
    return stmt.get(questionId);
  }

  incrementQuestionUsage(questionId) {
    const stmt = this.db.prepare(`
      UPDATE questions 
      SET usage_count = usage_count + 1 
      WHERE id = ?
    `);
    return stmt.run(questionId);
  }

  getTopQuestions(limit = 50) {
    const stmt = this.db.prepare(`
      SELECT * FROM questions 
      WHERE is_premium = 0
      ORDER BY usage_count DESC
      LIMIT ?
    `);
    return stmt.all(limit);
  }

  // Word operations
  insertWord(word, frequencyRank) {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO words (word, frequency_rank, length)
      VALUES (?, ?, ?)
    `);
    return stmt.run(word, frequencyRank, word.length);
  }

  insertWordSuggestions(prefix, suggestions) {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO word_suggestions (prefix, suggestions)
      VALUES (?, ?)
    `);
    return stmt.run(prefix, JSON.stringify(suggestions));
  }

  getWordSuggestions(prefix) {
    const stmt = this.db.prepare(`
      SELECT suggestions FROM word_suggestions WHERE prefix = ?
    `);
    const result = stmt.get(prefix.toLowerCase());
    return result ? JSON.parse(result.suggestions) : [];
  }

  // Asset operations
  createAsset(id, userId, assetUrl, thumbnailUrl, tags, isPublic) {
    const stmt = this.db.prepare(`
      INSERT INTO shared_assets (id, user_id, asset_url, thumbnail_url, tags, is_public)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    return stmt.run(id, userId, assetUrl, thumbnailUrl, JSON.stringify(tags), isPublic ? 1 : 0);
  }

  getPublicAssets(limit = 50) {
    const stmt = this.db.prepare(`
      SELECT a.*, u.pseudo_name as creator_name
      FROM shared_assets a
      JOIN users u ON a.user_id = u.id
      WHERE a.is_public = 1
      ORDER BY a.usage_count DESC
      LIMIT ?
    `);
    return stmt.all(limit);
  }

  incrementAssetUsage(assetId) {
    const stmt = this.db.prepare(`
      UPDATE shared_assets 
      SET usage_count = usage_count + 1 
      WHERE id = ?
    `);
    return stmt.run(assetId);
  }

  // Conversation operations
  createConversation(id, user1Id, user2Id) {
    const stmt = this.db.prepare(`
      INSERT INTO conversations (id, user1_id, user2_id)
      VALUES (?, ?, ?)
    `);
    return stmt.run(id, user1Id, user2Id);
  }

  addConversationTurn(conversationId, turnNumber, turnType, userIndex, questionId, responseText) {
    const stmt = this.db.prepare(`
      INSERT INTO conversation_turns 
      (conversation_id, turn_number, turn_type, user_index, question_id, response_text)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    return stmt.run(conversationId, turnNumber, turnType, userIndex, questionId, responseText);
  }

  markConversationRevealed(conversationId) {
    const stmt = this.db.prepare(`
      UPDATE conversations 
      SET revealed = 1, ended_at = strftime('%s', 'now')
      WHERE id = ?
    `);
    return stmt.run(conversationId);
  }

  endConversation(conversationId, turnCount) {
    const stmt = this.db.prepare(`
      UPDATE conversations 
      SET ended_at = strftime('%s', 'now'), turn_count = ?
      WHERE id = ?
    `);
    return stmt.run(turnCount, conversationId);
  }

  // Stats operations
  getOrCreateUserStats(userId) {
    let stats = this.db.prepare('SELECT * FROM user_stats WHERE user_id = ?').get(userId);
    
    if (!stats) {
      this.db.prepare(`
        INSERT INTO user_stats (user_id) VALUES (?)
      `).run(userId);
      stats = this.db.prepare('SELECT * FROM user_stats WHERE user_id = ?').get(userId);
    }
    
    return stats;
  }

  incrementUserStats(userId, field) {
    const stmt = this.db.prepare(`
      UPDATE user_stats 
      SET ${field} = ${field} + 1 
      WHERE user_id = ?
    `);
    return stmt.run(userId);
  }

  getMatchCountToday(userId) {
    const today = new Date().toISOString().split('T')[0];
    const stats = this.getOrCreateUserStats(userId);
    
    if (stats.last_match_date === today) {
      return stats.matches_today;
    }
    
    // Reset counter for new day
    this.db.prepare(`
      UPDATE user_stats 
      SET matches_today = 0, last_match_date = ?
      WHERE user_id = ?
    `).run(today, userId);
    
    return 0;
  }

  incrementMatchesToday(userId) {
    const today = new Date().toISOString().split('T')[0];
    const stmt = this.db.prepare(`
      UPDATE user_stats 
      SET matches_today = matches_today + 1, last_match_date = ?
      WHERE user_id = ?
    `);
    return stmt.run(today, userId);
  }

  close() {
    this.db.close();
  }
}

module.exports = DatabaseService;