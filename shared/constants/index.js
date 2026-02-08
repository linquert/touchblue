/**
 * Shared Constants for TOUCHBLUE
 * Used by both client and server
 */
const PLAYGROUND_TYPES = {
  MUSIC: 'music',
  QUICK_DRAW: 'quick_draw',
  ART_SHOP: 'art_shop'
};

const TIERS = {
  FREE: {
    name: 'Free',
    price: 0,
    features: {
      dailyMatches: 10,
      canForkQuestions: false,
      canUploadAssets: false,
      questionRefreshes: 2,
      priorityMatching: false
    }
  },
  COLLEGE: {
    name: 'College',
    price: 0,
    features: {
      dailyMatches: 50,
      canForkQuestions: true,
      canUploadAssets: true,
      questionRefreshes: 3,
      priorityMatching: false,
      badge: '🎓'
    },
    requirements: {
      verifiedEmail: true,
      emailDomains: ['.edu', '.ac.uk', '.ac.in', '.edu.au']
    }
  },
  PAID: {
    name: 'Premium Beta',
    price: 5,
    features: {
      dailyMatches: -1, // unlimited
      canForkQuestions: true,
      canUploadAssets: true,
      questionRefreshes: 5,
      priorityMatching: true,
      badge: '⭐',
      earlyAccess: true
    }
  }
};

const QUESTION_CATEGORIES = {
  ICEBREAKER: 'icebreaker',
  DEEP: 'deep',
  PLAYFUL: 'playful',
  WEIRD: 'weird',
  CREATIVE: 'creative'
};

const TURN_PHASES = {
  QUESTION: 'question',
  RESPONSE: 'response',
  REVEALED: 'revealed',
  REVEAL_PROMPT: 'reveal_prompt'
};

const MATCH_STATES = {
  SEARCHING: 'searching',
  ACTIVE: 'active',
  REVEAL_VOTING: 'reveal_voting',
  REVEALED: 'revealed',
  ENDED: 'ended'
};

const TIMEOUTS = {
  RESPONSE_TIMEOUT_MS: 180000, // 3 minutes
  INACTIVE_TIMEOUT_MS: 300000, // 5 minutes
  REVEAL_VOTE_TIMEOUT_MS: 120000, // 2 minutes
  SESSION_TTL_SECONDS: 3600, // 1 hour
  MATCH_TTL_SECONDS: 1800 // 30 minutes
};

const LIMITS = {
  MIN_WORD_PREFIX_LENGTH: 3,
  MAX_WORD_PREFIX_LENGTH: 6,
  MAX_SUGGESTIONS_PER_PREFIX: 6,
  MIN_TURNS_FOR_REVEAL: 4,
  MAX_TURNS_FOR_REVEAL: 8,
  MAX_RESPONSE_LENGTH: 500,
  MAX_ASSET_SIZE_BYTES: 5 * 1024 * 1024 // 5MB
};

// Socket.io event names
const SOCKET_EVENTS = {
  // Client -> Server
  FIND_MATCH: 'find_match',
  CANCEL_MATCH: 'cancel_match',
  SELECT_QUESTION: 'select_question',
  REFRESH_QUESTIONS: 'refresh_questions',
  GET_WORD_SUGGESTIONS: 'get_word_suggestions',
  SUBMIT_RESPONSE: 'submit_response',
  VOTE_REVEAL: 'vote_reveal',
  CONTINUE_ANONYMOUS: 'continue_anonymous',
  SEND_FREE_TEXT: 'send_free_text',
  SEND_ASSET: 'send_asset',
  EXIT_CONVERSATION: 'exit_conversation',
  FORK_QUESTION: 'fork_question',
  UPLOAD_ASSET: 'upload_asset',
  
  // Server -> Client
  MATCH_FOUND: 'match_found',
  MATCH_FAILED: 'match_failed',
  YOUR_TURN_QUESTION: 'your_turn_question',
  YOUR_TURN_RESPONSE: 'your_turn_response',
  WAIT_FOR_QUESTION: 'wait_for_question',
  WAIT_FOR_RESPONSE: 'wait_for_response',
  QUESTION_RECEIVED: 'question_received',
  RESPONSE_RECEIVED: 'response_received',
  QUESTIONS_REFRESHED: 'questions_refreshed',
  WORD_SUGGESTIONS: 'word_suggestions',
  REVEAL_AVAILABLE: 'reveal_available',
  WAITING_FOR_REVEAL: 'waiting_for_reveal',
  REVEALED: 'revealed',
  FREE_TEXT_MESSAGE: 'free_text_message',
  ASSET_RECEIVED: 'asset_received',
  MATCH_ENDED: 'match_ended',
  PARTNER_EXITED: 'partner_exited',
  FORKED_QUESTIONS: 'forked_questions',
  ASSET_UPLOADED: 'asset_uploaded',
  UPGRADE_REQUIRED: 'upgrade_required',
  ERROR: 'error',
  PLAYGROUND_START: 'playground_start',
  MUSIC_NOTE: 'music_note', // { note, instrument, velocity }
  TOGGLE_PLAYGROUND: 'toggle_playground', 
  // Quick Draw
  DRAW_PIXEL: 'draw_pixel', // { x, y, color }
  DRAW_CLEAR: 'draw_clear',
  
  // Art Shop
  PLACE_CHARM: 'place_charm', // { charmId, x, y, animation }
  UPDATE_CHARM: 'update_charm'
};

// Export for Node.js
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    TIERS,
    QUESTION_CATEGORIES,
    TURN_PHASES,
    MATCH_STATES,
    TIMEOUTS,
    LIMITS,
    SOCKET_EVENTS
  };
}

// Export for browser
if (typeof window !== 'undefined') {
  window.TOUCHBLUE_CONSTANTS = {
    TIERS,
    QUESTION_CATEGORIES,
    TURN_PHASES,
    MATCH_STATES,
    TIMEOUTS,
    LIMITS,
    SOCKET_EVENTS
  };
}