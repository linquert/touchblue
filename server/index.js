/**
 * TOUCHBLUE Server
 * Main entry point
 */

require('dotenv').config();
const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');

// Services
const DatabaseService = require('./services/database.service');
const RedisService = require('./services/redis.service');
const MatchmakingService = require('./services/matchmaking.service');
const ConversationService = require('./services/conversation.service');
const QuestionService = require('./services/question.service');
const WordService = require('./services/word.service');
const SessionRecoveryService = require('./services/session-recovery.service');
// Socket handler
const SocketHandler = require('./sockets/handler');

const authRoutes = require('./api/auth.routes');
const passport = require('passport');
const apiRoutes = require('./api/routes'); 

class TouchBlueServer {
  constructor() {
    this.app = express();
    this.server = createServer(this.app);
    this.io = new Server(this.server, {
      cors: {
        origin: process.env.CORS_ORIGIN || '*',
        methods: ['GET', 'POST']
      }
    });

    this.port = process.env.PORT || 3000;
    this.services = {};
  }

  async initialize() {
    console.log('🚀 Initializing TOUCHBLUE server...');

    // Initialize services
    await this.initializeServices();

    // Setup middleware
    this.setupMiddleware();

    // Setup routes
    this.setupRoutes();

    // Setup Socket.io
    this.setupSocketIO();

    // Start matchmaking
    this.startMatchmaking();

    console.log('✅ Server initialized');
  }

  async initializeServices() {
    console.log('📦 Initializing services...');

    // Database
    const dbPath = process.env.DB_PATH || './data/touchblue.db';
    this.services.db = new DatabaseService(dbPath);
    console.log('  ✓ Database initialized');

    // Redis
    this.services.redis = new RedisService({
      host: process.env.REDIS_HOST,
      port: process.env.REDIS_PORT,
      password: process.env.REDIS_PASSWORD
    });
    await this.services.redis.connect();
    console.log('  ✓ Redis connected');

    // Question Service
    this.services.question = new QuestionService(this.services.db);
    console.log('  ✓ Question service ready');

    // Word Service
    this.services.word = new WordService(this.services.db);
    this.services.word.warmupCache(); // Pre-load common prefixes
    console.log('  ✓ Word service ready');

    // Conversation Service
    this.services.conversation = new ConversationService(
      this.services.redis,
      this.services.db,
      this.services.question
    );
    console.log('  ✓ Conversation service ready');

    // Matchmaking Service
    this.services.matchmaking = new MatchmakingService(
      this.services.redis,
      this.services.db
    );
    console.log('  ✓ Matchmaking service ready');
    this.services.sessionRecovery = new SessionRecoveryService(
        this.services.redis,
        this.services.db
    );
    console.log('  ✓ Session recovery service ready');
    
     const config = require('./config'); // Ensure config is available
    const AuthService = require('./services/auth.service');
    this.services.authService = new AuthService(this.services.db, config);
    console.log('  ✓ Auth service ready');
}

setupMiddleware() {
    // Security
    this.app.use(helmet({
      contentSecurityPolicy: false // Allow WebSocket connections
    }));

    // CORS
    this.app.use(cors());

    // Body parsing
    this.app.use(express.json());
    this.app.use(express.urlencoded({ extended: true }));

    // Static files (client)
    this.app.use(express.static(path.join(__dirname, '../client')));
    
    // --- ADD THIS LINE HERE ---
    // Static files (shared) - Map /shared URL to the shared folder on disk
    this.app.use('/shared', express.static(path.join(__dirname, '../shared'))); 
    this.app.use(passport.initialize());

    // Request logging
    this.app.use((req, res, next) => {
      console.log(`${req.method} ${req.path}`);
      next();
    });
  }

  setupRoutes() {
    // API routes
    this.app.use('/api', apiRoutes(this.services));
    this.app.use('/api/auth', authRoutes(this.services));
    // Health check
    this.app.get('/health', (req, res) => {
      res.json({
        status: 'ok',
        uptime: process.uptime(),
        timestamp: Date.now()
      });
    });

    // Serve client for all other routes (SPA)
    this.app.get('*', (req, res) => {
      res.sendFile(path.join(__dirname, '../client/index.html'));
    });

    // Error handler
    this.app.use((err, req, res, next) => {
      console.error('Error:', err);
      res.status(500).json({
        error: 'Internal server error',
        message: process.env.NODE_ENV === 'development' ? err.message : undefined
      });
    });
  }

  setupSocketIO() {
    console.log('🔌 Setting up Socket.io...');

    this.socketHandler = new SocketHandler(this.io, this.services);
    this.socketHandler.setMatchmakingCallback();

    console.log('  ✓ Socket.io ready');
  }

  startMatchmaking() {
    console.log('🎯 Starting matchmaking service...');
    
    // Override the matchmaking service's processQueue to notify via sockets
    const originalProcessQueue = this.services.matchmaking.processQueue.bind(this.services.matchmaking);
    
    this.services.matchmaking.processQueue = async () => {
      const match = await originalProcessQueue();
      if (match) {
        // Notify users of the new match
        this.socketHandler.notifyMatchCreated(match);
      }
      return match;
    };

    this.services.matchmaking.startMatchmaking(1000);
    console.log('  ✓ Matchmaking started');
  }

  async start() {
    await this.initialize();

    this.server.listen(this.port, () => {
      console.log('');
      console.log('╔════════════════════════════════════════╗');
      console.log('║                                        ║');
      console.log('║         TOUCHBLUE SERVER               ║');
      console.log('║                                        ║');
      console.log('╚════════════════════════════════════════╝');
      console.log('');
      console.log(`🌐 Server running on http://localhost:${this.port}`);
      console.log(`📊 Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log('');
      console.log('Ready to connect strangers! 🎮✨');
      console.log('');
    });
  }

  async stop() {
    console.log('🛑 Shutting down server...');

    // Stop matchmaking
    this.services.matchmaking.stopMatchmaking();

    // Close connections
    await this.services.redis.disconnect();
    this.services.db.close();

    // Close server
    this.server.close();

    console.log('✅ Server shut down gracefully');
  }
}

// Handle graceful shutdown
const server = new TouchBlueServer();

process.on('SIGTERM', async () => {
  await server.stop();
  process.exit(0);
});

process.on('SIGINT', async () => {
  await server.stop();
  process.exit(0);
});

// Start server
server.start().catch((error) => {
  console.error('❌ Failed to start server:', error);
  process.exit(1);
});

module.exports = TouchBlueServer;