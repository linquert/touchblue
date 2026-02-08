/**
 * FIXED Word Suggestion Service
 * Now properly handles 1-2 letter words and improved custom word logic
 */

const { LIMITS } = require('../../shared/constants');

class WordService {
  constructor(dbService) {
    this.db = dbService;
    this.cache = new Map();
  }

  /**
   * IMPROVED: Now accepts 1-letter words
   */
  getSuggestions(fullText) {
    if (!fullText) return [];

    // Split by spaces to find the active word being typed
    const tokens = fullText.trim().split(/\s+/);
    const activeWord = tokens[tokens.length - 1];

    // Sanitize: Remove punctuation/numbers for lookup
    const normalizedPrefix = activeWord.toLowerCase().replace(/[^a-z]/g, '');

    // FIXED: Return empty only if truly empty
    if (normalizedPrefix.length === 0) {
      return [];
    }
    
    // Check Cache
    if (this.cache.has(normalizedPrefix)) {
      return this.cache.get(normalizedPrefix);
    }

    // Database Lookup
    const suggestions = this.db.getWordSuggestions(normalizedPrefix);
    
    // Cache 1-3 letter words (high traffic)
    if (normalizedPrefix.length <= 3 && suggestions.length > 0) {
      this.cache.set(normalizedPrefix, suggestions);
    }

    return suggestions;
  }

  /**
   * IMPROVED: Builds dictionary including 1-2 letter words
   */
  buildDictionary(words) {
    console.log('📖 Building word suggestion dictionary...');
    
    // Critical short words to ensure are included
    const criticalShortWords = [
      'i', 'a', 'to', 'in', 'it', 'is', 'my', 'me', 'we', 'us',
      'he', 'she', 'do', 'go', 'no', 'so', 'am', 'an', 'as', 'at',
      'be', 'by', 'if', 'of', 'on', 'or', 'up', 'ok', 'oh', 'hi'
    ];

    // Ensure critical words are at the front
    const allWords = [...criticalShortWords];
    words.forEach(({ word }) => {
      if (!allWords.includes(word)) {
        allWords.push(word);
      }
    });

    let count = 0;
    const suggestions = {};

    allWords.forEach((word, rank) => {
      this.db.insertWord(word, rank + 1);

      // FIXED: Start loop at 1 to allow short words
      for (let len = 1; len <= Math.min(LIMITS.MAX_WORD_PREFIX_LENGTH, word.length); len++) {
        const prefix = word.substring(0, len).toLowerCase();
        
        if (!suggestions[prefix]) {
          suggestions[prefix] = [];
        }
        
        if (suggestions[prefix].length < LIMITS.MAX_SUGGESTIONS_PER_PREFIX) {
          suggestions[prefix].push(word);
        }
      }
      
      count++;
      if (count % 1000 === 0) {
        console.log(`  Processed ${count} words...`);
      }
    });

    console.log('💾 Storing suggestions in database...');
    
    // Use transaction for speed
    const insertTx = this.db.db.transaction((items) => {
      for (const [prefix, list] of Object.entries(items)) {
        this.db.insertWordSuggestions(prefix, list);
      }
    });

    insertTx(suggestions);
    
    console.log(`✅ Dictionary built: ${count} words, ${Object.keys(suggestions).length} prefixes`);
    console.log(`✅ Short words included: ${criticalShortWords.length} critical words`);
    
    return { 
      wordCount: count,
      prefixCount: Object.keys(suggestions).length
    };
  }

  warmupCache() {
    // Pre-cache common short words
    const common = [
      'i', 'a', 'to', 'in', 'it', 'is', 'my', 'the', 'and', 'you',
      'we', 'be', 'do', 'go', 'he', 'she', 'no', 'so', 'am', 'at',
      'of', 'on', 'or', 'up', 'by', 'if', 'me', 'us', 'ok', 'oh'
    ];
    
    let cached = 0;
    common.forEach(p => {
      const res = this.db.getWordSuggestions(p);
      if (res.length) {
        this.cache.set(p, res);
        cached++;
      }
    });
    
    console.log(`  ✓ Pre-cached ${cached} common short words`);
  }

  /**
   * Helper: Check if a word is reasonable for custom input
   */
  isReasonableCustomWord(word) {
    // Minimum 2 characters
    if (word.length < 2) return false;
    
    // Maximum 20 characters
    if (word.length > 20) return false;
    
    // Only letters (no numbers, special chars)
    if (!/^[a-z]+$/i.test(word)) return false;
    
    // Not all same character (aaa, xxx)
    if (/^(.)\1+$/.test(word)) return false;
    
    return true;
  }
}

module.exports = WordService;