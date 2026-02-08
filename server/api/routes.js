/**
 * REST API Routes
 * HTTP endpoints for non-realtime operations
 */

const express = require('express');
const router = express.Router();

module.exports = (services) => {
  const { db, redis } = services;

  /**
   * GET /api/leaderboard/questions
   * Get most-asked questions
   */
  router.get('/leaderboard/questions', async (req, res) => {
    try {
      const limit = parseInt(req.query.limit) || 50;
      const questions = db.getTopQuestions(limit);
      
      res.json({
        success: true,
        questions: questions.map(q => ({
          id: q.id,
          text: q.text,
          category: q.category,
          usageCount: q.usage_count
        }))
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  });

  /**
   * GET /api/leaderboard/assets
   * Get most-used public assets
   */
  router.get('/leaderboard/assets', async (req, res) => {
    try {
      const limit = parseInt(req.query.limit) || 50;
      const assets = db.getPublicAssets(limit);
      
      res.json({
        success: true,
        assets: assets.map(a => ({
          id: a.id,
          url: a.asset_url,
          thumbnailUrl: a.thumbnail_url,
          tags: JSON.parse(a.tags || '[]'),
          usageCount: a.usage_count,
          creator: a.creator_name
        }))
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  });

  /**
   * GET /api/stats
   * Get server statistics
   */
  router.get('/stats', async (req, res) => {
    try {
      const activeConnections = await redis.getActiveConnectionCount();
      const queueSize = await redis.getQueueSize();
      const matchesToday = await redis.getMetric('matches_created');

      res.json({
        success: true,
        stats: {
          activeConnections,
          queueSize,
          matchesToday,
          uptime: process.uptime(),
          timestamp: Date.now()
        }
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  });

  /**
   * GET /api/user/:userId/stats
   * Get user statistics
   * (Future: require authentication)
   */
  router.get('/user/:userId/stats', async (req, res) => {
    try {
      const { userId } = req.params;
      const stats = db.getOrCreateUserStats(userId);
      
      res.json({
        success: true,
        stats
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  });

  /**
   * POST /api/auth/google
   * Google OAuth authentication
   * (Placeholder - implement when enabling premium features)
   */
  router.post('/auth/google', async (req, res) => {
    res.status(501).json({
      success: false,
      message: 'Authentication not yet implemented - coming in premium release'
    });
  });

  /**
   * POST /api/subscribe
   * Subscribe to premium tier
   * (Placeholder - implement with Stripe)
   */
  router.post('/subscribe', async (req, res) => {
    res.status(501).json({
      success: false,
      message: 'Premium subscriptions coming soon!'
    });
  });

  return router;
};