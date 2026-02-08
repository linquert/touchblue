/**
 * Question Service
 * Handles question selection and recommendations
 * 
 * FUTURE: Advanced recommendation system based on:
 * - User engagement patterns
 * - Question effectiveness scores
 * - Collaborative filtering
 * - Conversation context
 */

const { QUESTION_CATEGORIES, LIMITS } = require('../../shared/constants');

class QuestionService {
  constructor(dbService) {
    this.db = dbService;
  }

  /**
   * Recommend questions for a specific turn
   * CURRENT: Simple category-based selection
   * FUTURE: ML-based personalized recommendations
   */
  recommendQuestions(turnCount, categoryHistory = [], limit = 4) {
    // Phase-based category selection
    let primaryCategory;
    
    if (turnCount < 3) {
      primaryCategory = QUESTION_CATEGORIES.ICEBREAKER;
    } else if (turnCount < 6) {
      primaryCategory = Math.random() > 0.5 
        ? QUESTION_CATEGORIES.PLAYFUL 
        : QUESTION_CATEGORIES.CREATIVE;
    } else if (turnCount < 10) {
      primaryCategory = Math.random() > 0.5 
        ? QUESTION_CATEGORIES.DEEP 
        : QUESTION_CATEGORIES.WEIRD;
    } else {
      // Late game - any category
      const allCategories = Object.values(QUESTION_CATEGORIES);
      primaryCategory = allCategories[Math.floor(Math.random() * allCategories.length)];
    }
    
    // Get questions from primary category
    const primary = this.db.getQuestionsByCategory(primaryCategory, 3);
    
    // Get 1 from different category for variety
    const otherCategories = Object.values(QUESTION_CATEGORIES)
      .filter(cat => cat !== primaryCategory);
    const secondaryCategory = otherCategories[Math.floor(Math.random() * otherCategories.length)];
    const secondary = this.db.getQuestionsByCategory(secondaryCategory, 1);
    
    return [...primary, ...secondary].slice(0, limit);
  }

  /**
   * Get a question by ID and increment usage
   */
  selectQuestion(questionId) {
    const question = this.db.getQuestionById(questionId);
    if (question) {
      this.db.incrementQuestionUsage(questionId);
    }
    return question;
  }

  /**
   * Get leaderboard of most-asked questions
   */
  getQuestionLeaderboard(limit = 50) {
    return this.db.getTopQuestions(limit);
  }

  /**
   * Fork a question to create variations (Premium feature)
   * CURRENT: Simple string manipulation
   * FUTURE: Could use LLM for more creative variations (optional)
   */
  forkQuestion(seedQuestionId, userPhrase, userId) {
    const seedQuestion = this.db.getQuestionById(seedQuestionId);
    if (!seedQuestion) {
      throw new Error('Seed question not found');
    }

    // Create variations using simple templates
    const variations = [
      `${seedQuestion.text} ${userPhrase}?`,
      `What about ${userPhrase}?`,
      `${userPhrase} - ${seedQuestion.text}`
    ].filter(v => v.length <= 200); // Reasonable length limit

    return variations;
  }

  /**
   * Create custom question (Premium feature)
   */
  createCustomQuestion(text, category, userId) {
    const { v4: uuidv4 } = require('uuid');
    const questionId = uuidv4();
    
    this.db.createQuestion(questionId, text, category, true, userId);
    
    return questionId;
  }

  /**
   * FUTURE: Personalized question recommendations
   * Based on user history and preferences
   */
  async getPersonalizedQuestions(userId, context) {
    // TODO: Implement ML-based personalization
    // 
    // Factors to consider:
    // - User's past question selections
    // - Questions that led to long conversations
    // - Questions that led to reveals
    // - Similar users' preferences (collaborative filtering)
    // - Time of day, mood indicators, etc.
    
    throw new Error('Not yet implemented - using category-based for now');
  }

  /**
   * FUTURE: Question effectiveness scoring
   * Track which questions lead to better conversations
   */
  async calculateQuestionEffectiveness(questionId) {
    // TODO: Implement effectiveness metrics
    // 
    // Metrics to track:
    // - Average conversation length after this question
    // - Reveal rate after this question
    // - User satisfaction signals
    // - Response depth/quality
    
    throw new Error('Not yet implemented');
  }

  /**
   * FUTURE: Adaptive question difficulty
   * Adjust question complexity based on conversation flow
   */
  async adjustQuestionDifficulty(conversationContext) {
    // TODO: Implement adaptive difficulty
    // 
    // Start easy (icebreakers)
    // Gradually increase depth
    // Adapt based on user responses
    // Use RL to optimize progression
    
    throw new Error('Not yet implemented');
  }
}

module.exports = QuestionService;