/**
 * Basic Google OAuth Authentication
 * Simple implementation for development phase
 */

const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
class AuthService {
  constructor(dbService, config) {
    this.db = dbService;
    this.config = config;
    this.setupGoogleStrategy();
  }

setupGoogleStrategy() {
  if (!this.config.oauth.google.clientId) {
    console.log('⚠️ Google OAuth not configured in .env - skipping strategy registration');
    return;
  }
  passport.use(new GoogleStrategy({
      clientID: this.config.oauth.google.clientId,
      clientSecret: this.config.oauth.google.clientSecret,
      callbackURL: this.config.oauth.google.callbackURL
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        const user = await this.findOrCreateGoogleUser(profile);
        done(null, user);
      } catch (error) {
        done(error, null);
      }
    }
  ));

  // ADD THIS LOG:
  console.log('  ✓ Google OAuth strategy registered with Passport');


    passport.serializeUser((user, done) => {
      done(null, user.id);
    });

    passport.deserializeUser(async (id, done) => {
      try {
        const user = this.db.getUserById(id);
        done(null, user);
      } catch (error) {
        done(error, null);
      }
    });
  }

  async findOrCreateGoogleUser(profile) {
    // Check if user exists
    let user = this.db.db.prepare(`
      SELECT * FROM users WHERE google_id = ?
    `).get(profile.id);
    
    if (user) {
      // Update last login
      this.db.db.prepare(`
        UPDATE users SET last_login_at = ? WHERE id = ?
      `).run(Math.floor(Date.now() / 1000), user.id);
      
      return user;
    }
    
    // Create new user
    const userId = uuidv4();
    const pseudoName = this.generatePseudoName();
    const email = profile.emails && profile.emails[0] ? profile.emails[0].value : null;
    
    this.db.db.prepare(`
      INSERT INTO users (id, google_id, email, pseudo_name, tier, created_at, last_login_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      profile.id,
      email,
      pseudoName,
      'FREE',
      Date.now(),
      Date.now()
    );
    
    // Create stats entry
    this.db.getOrCreateUserStats(userId);
    
    user = this.db.getUserById(userId);
    
    console.log(`✅ New user created: ${userId} (${email})`);
    
    return user;
  }

  generatePseudoName() {
    const adjectives = ['Crystal', 'Neon', 'Cosmic', 'Shadow', 'Velvet', 'Thunder', 'Mystic', 'Silver', 'Golden', 'Azure'];
    const nouns = ['Phoenix', 'Dragon', 'Wolf', 'Tiger', 'Eagle', 'Falcon', 'Panther', 'Lion', 'Bear', 'Fox'];
    const number = Math.floor(Math.random() * 100);
    
    const adj = adjectives[Math.floor(Math.random() * adjectives.length)];
    const noun = nouns[Math.floor(Math.random() * nouns.length)];
    
    return `${adj}${noun}${number}`;
  }

  generateJWT(user) {
    return jwt.sign(
      { 
        userId: user.id, 
        email: user.email,
        tier: user.tier
      },
      this.config.session.secret,
      { expiresIn: '7d' }
    );
  }

  verifyJWT(token) {
    try {
      return jwt.verify(token, this.config.session.secret);
    } catch (error) {
      return null;
    }
  }

  // Middleware to protect routes
  authenticateJWT(req, res, next) {
    const authHeader = req.headers.authorization;
    
    if (!authHeader) {
      return res.status(401).json({ error: 'No authorization header' });
    }
    
    const token = authHeader.split(' ')[1];
    
    const payload = this.verifyJWT(token);
    
    if (!payload) {
      return res.status(403).json({ error: 'Invalid token' });
    }
    
    req.user = payload;
    next();
  }
}

module.exports = AuthService;