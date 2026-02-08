/**
 * TOUCHBLUE Client Application
 * Manages UI state and Socket.io communication
 */
class AuthManager {
  constructor(app) {
    this.app = app;
    this.user = null;
    this.token = localStorage.getItem('touchblue_token');
    this.checkUrlForToken();
  }

  checkUrlForToken() {
    const urlParams = new URLSearchParams(window.location.search);
    const token = urlParams.get('token');
    if (token) {
      this.token = token;
      localStorage.setItem('touchblue_token', token);
      // Clean the URL
      window.history.replaceState({}, document.title, "/");
    }
  }

  loginWithGoogle() {
    // Redirect to the backend route we reviewed earlier
    window.location.href = '/api/auth/google';
  }

  logout() {
    this.user = null;
    this.token = null;
    localStorage.removeItem('touchblue_token');
    window.location.reload();
  }
}

class TouchBlueClient {
  constructor() {
    // NEW: Use SocketManager instead of direct io()
    this.socketManager = new SocketManager(this);
    this.connectionStatus = new ConnectionStatus();
    
    this.socket = null; // Will be set by SocketManager
    this.session = null;
    this.currentMatch = null;
    this.currentState = 'loading';
    this.playgrounds = new PlaygroundManager(this);
    this.authManager = new AuthManager(this); 

    // Get constants
    this.EVENTS = window.TOUCHBLUE_CONSTANTS.SOCKET_EVENTS;
    this.LIMITS = window.TOUCHBLUE_CONSTANTS.LIMITS;
    
    this.wordBuilder = new WordBuilder();
  }

emit(event, data) {
  return this.socketManager.emit(event, data);
}

// client/js/app.js

async initialize() {
    console.log('🎮 Initializing TOUCHBLUE client...');
    
    // 1. Initialize the UI first (so elements exist in the DOM)
    this.setupUI();
    
    // 2. Initialize the manager (this creates the socket instance)
    this.socketManager.initialize();
    
    // 3. NOW assign the socket reference to the app
    this.socket = this.socketManager.socket;
    
    // 4. NOW that this.socket is no longer null, register your listeners
    this.registerSocketListeners();
    
    console.log('✅ Client initialized');
}
registerSocketListeners() {
    // Matchmaking
    this.socket.on('queue_joined', (data) => this.handleQueueJoined(data));
    this.socket.on(this.EVENTS.MATCH_FOUND, (data) => this.handleMatchFound(data));
    
    // Turn State Updates
    this.socket.on(this.EVENTS.YOUR_TURN_QUESTION, (data) => this.handleYourTurnQuestion(data));
    this.socket.on(this.EVENTS.WAIT_FOR_QUESTION, () => this.handleWaitForQuestion());
    this.socket.on(this.EVENTS.YOUR_TURN_RESPONSE, (data) => this.handleYourTurnResponse(data));
    this.socket.on(this.EVENTS.WAIT_FOR_RESPONSE, () => this.handleWaitForResponse());
    
    // Conversation Updates
    this.socket.on('conversation_update', (data) => {
        this.updateConversationLog(data.log);
        this.currentMatch.turnCount = data.turnCount;
    });

    this.socket.on(this.EVENTS.WORD_SUGGESTIONS, (data) => {
        this.wordBuilder.showSuggestions(data.suggestions);
    });

    // Reveal System
    this.socket.on(this.EVENTS.REVEAL_AVAILABLE, () => this.handleRevealAvailable());
    this.socket.on(this.EVENTS.REVEALED, (data) => this.handleRevealed(data));

    // Lifecycle
    this.socket.on(this.EVENTS.MATCH_ENDED, (data) => this.handleMatchEnded(data));
    this.socket.on(this.EVENTS.PARTNER_EXITED, () => this.handlePartnerExited());
    
    // Playground / Mini-app Sync
    this.socket.on('playground_action', (payload) => {
        this.playgrounds.handleIncoming(payload.type, payload.data);
    });
    
    this.socket.on(this.EVENTS.TOGGLE_PLAYGROUND, (data) => {
        const overlay = document.getElementById(`${data.gameType}-playground`);
        if (overlay) {
            overlay.style.display = data.isOpen ? 'flex' : 'none';
            if (data.isOpen) this.playgrounds.launch(data.gameType);
            else this.playgrounds.close();
        }
    });

    this.socket.on(this.EVENTS.ERROR, (data) => this.showError(data.message));
  }


// Error display
showError(message) {
  // You can implement a toast/modal here
  console.error(message);
  // For now, just use alert
  if (message && !message.includes('ping')) {
    alert(message);
  }
}

// Match restoration
// ===== STATE RESTORATION =====

restoreMatch(match) {
  console.log('🔄 Restoring match:', match);
  
  this.currentMatch = match;
  this.showScreen('chat-screen');
  
  // Restore complete conversation log
  this.updateConversationLog(match.conversationLog);
  
  // Restore turn state
  this.restoreTurnState(match);
  
  // Restore reveal state if applicable
  if (match.state === 'reveal_voting') {
    this.handleRevealAvailable();
  } else if (match.state === 'revealed') {
    // Show free text chat
    this.showFreeTextChat();
  }
}

restoreTurnState(match) {
  // Determine which user index I am
  const mySessionId = this.session.sessionId;
  const myIndex = match.users.findIndex(u => u.sessionId === mySessionId);
  const isMyTurn = match.currentTurn === myIndex;
  
  // Update turn indicator
  const turnPhases = {
    'question': isMyTurn ? 'YOUR TURN TO ASK' : 'WAITING FOR QUESTION',
    'response': !isMyTurn ? 'YOUR TURN TO ANSWER' : 'WAITING FOR RESPONSE',
    'reveal_prompt': 'REVEAL AVAILABLE',
    'revealed': 'CHAT REVEALED'
  };
  
  this.setTurnIndicator(turnPhases[match.currentPhase] || '');
  
  // Show appropriate UI
  if (match.currentPhase === 'question' && isMyTurn) {
    const questions = this.question.recommendQuestions(match.turnCount);
    this.showQuestionPicker(questions, 0);
  } else if (match.currentPhase === 'response' && !isMyTurn) {
    const lastQuestion = match.conversationLog[match.conversationLog.length - 1];
    this.wordBuilder.reset();
    this.showWordBuilder(lastQuestion.text);
  } else if (match.currentPhase === 'reveal_prompt') {
    this.handleRevealAvailable();
  } else {
    this.showWaitingState('Waiting for partner...');
  }
}

showFreeTextChat() {
  const inputArea = document.getElementById('input-area');
  
  inputArea.innerHTML = `
    <div class="free-text-chat">
      <h3>Free Text Chat</h3>
      <input type="text" id="free-text-input" class="word-input-field" 
             placeholder="Type your message..." autocomplete="off">
      <button class="btn btn-primary" id="send-free-text-btn">SEND</button>
    </div>
  `;
  
  const input = document.getElementById('free-text-input');
  const sendBtn = document.getElementById('send-free-text-btn');
  
  const sendMessage = () => {
    const text = input.value.trim();
    if (text) {
      this.emit(this.EVENTS.SEND_FREE_TEXT, { text });
      input.value = '';
    }
  };
  
  sendBtn.addEventListener('click', sendMessage);
  input.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') sendMessage();
  });
  
  input.focus();
}

// ===== PARTNER STATUS =====

showPartnerStatus(status, message) {
  let indicator = document.getElementById('partner-status-indicator');
  
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.id = 'partner-status-indicator';
    indicator.className = 'partner-status';
    document.body.appendChild(indicator);
  }
  
  indicator.className = `partner-status ${status}`;
  indicator.textContent = message;
  
  // Auto-hide after 3 seconds
  setTimeout(() => {
    if (indicator.parentNode) {
      indicator.style.animation = 'slideOut 0.3s ease-out';
      setTimeout(() => {
        if (indicator.parentNode) {
          indicator.parentNode.removeChild(indicator);
        }
      }, 300);
    }
  }, 3000);
}

// ===== CONNECTION STATUS =====

showConnectionStatus(status, data) {
  this.connectionStatus.update(status, data);
}

updateLatencyIndicator(latency, quality) {
  this.connectionStatus.updateLatency(latency, quality);
}

// ===== ERROR HANDLING =====

showError(message) {
  console.error(message);
  if (message && !message.includes('ping')) {
    alert(message);
  }
}
// Partner status

setupUI() {

  document.getElementById('sign-in-btn').addEventListener('click', () => {
  if (this.authManager.user) {
    this.authManager.logout();
  } else {
    this.authManager.loginWithGoogle();
  }
});
document.getElementById('open-music-btn')?.addEventListener('click', () => {
    document.getElementById('music-playground').style.display = 'flex';
    this.playgrounds.launch('music');
    this.socket.emit(this.EVENTS.TOGGLE_PLAYGROUND, { isOpen: true, gameType: 'music' });
});

document.getElementById('close-music-btn').addEventListener('click', () => {
    document.getElementById('music-playground').style.display = 'none';
    this.playgrounds.close();
    this.socket.emit(this.EVENTS.TOGGLE_PLAYGROUND, { isOpen: false });
});
    // QUICK DRAW TRIGGERS
    document.getElementById('open-draw-btn')?.addEventListener('click', () => {
        document.getElementById('draw-playground').style.display = 'flex';
        this.playgrounds.launch('draw');
        this.socket.emit(this.EVENTS.TOGGLE_PLAYGROUND, { isOpen: true, gameType: 'draw' });
    });

    document.getElementById('close-draw-btn')?.addEventListener('click', () => {
        document.getElementById('draw-playground').style.display = 'none';
        this.playgrounds.close();
        this.socket.emit(this.EVENTS.TOGGLE_PLAYGROUND, { isOpen: false });
    });

// Physical Keyboard Support
    document.getElementById('find-match-btn').addEventListener('click', () => {
      this.findMatch();
    });

    document.getElementById('cancel-match-btn').addEventListener('click', () => {
      this.cancelMatch();
    });

    document.getElementById('exit-chat-btn').addEventListener('click', () => {
      this.exitChat();
    });

    document.getElementById('leaderboard-btn').addEventListener('click', () => {
      this.showLeaderboard();
    });

    document.getElementById('back-from-leaderboard-btn').addEventListener('click', () => {
      this.showScreen('main-menu');
    });

    // Tab switching for leaderboard
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        this.switchTab(e.target.dataset.tab);
      });
    });
  }


  // ===== Session Management =====

handleSessionCreated(data) {
    console.log("🚀 Hiding loading screen, switching to menu...");
    this.session = data;
    
    const nameEl = document.getElementById('pseudo-name');
    if (nameEl) nameEl.textContent = data.pseudoName;
    
    this.showScreen('main-menu');
}

  // ===== Matchmaking =====

  findMatch() {
    this.emit(this.EVENTS.FIND_MATCH);
  }

  cancelMatch() {
    this.socket.emit(this.EVENTS.CANCEL_MATCH);
    this.showScreen('main-menu');
  }

  handleQueueJoined(data) {
    this.showScreen('matchmaking-screen');
    document.getElementById('queue-position').textContent = data.queuePosition;
  }

  handleMatchFound(data) {
    this.currentMatch = data;
    this.showScreen('chat-screen');
    console.log('Match found!', data);
  }

  // ===== Turn Handling =====

  handleYourTurnQuestion(data) {
    this.showQuestionPicker(data.questions, data.refreshesLeft);
    this.setTurnIndicator('YOUR TURN TO ASK');
  }

  handleWaitForQuestion() {
    this.showWaitingState('Waiting for question...');
    this.setTurnIndicator('WAITING FOR QUESTION');
  }

  handleYourTurnResponse(data) {
    this.wordBuilder.reset();
    this.showWordBuilder(data.questionText);
    this.setTurnIndicator('YOUR TURN TO ANSWER');
  }

  handleWaitForResponse() {
    this.showWaitingState('Waiting for response...');
    this.setTurnIndicator('WAITING FOR RESPONSE');
  }


addArtToChat(data) {
    const logEl = document.getElementById('conversation-log');
    const msgDiv = document.createElement('div');
    msgDiv.className = 'message system'; // Use system style
    
    // Generate Mini Grid for Preview
    // We create a tiny CSS grid to represent the pixels
    const pixelDivs = data.pixels.map(c => 
        `<div style="background-color:${c}"></div>`
    ).join('');

    msgDiv.innerHTML = `
        <div class="art-card">
            <div class="art-header">🎨 STRANGER SHARED ART</div>
            <div class="art-preview" style="
                display: grid; 
                grid-template-columns: repeat(${data.res}, 1fr); 
                grid-template-rows: repeat(${data.res}, 1fr);
            ">
                ${pixelDivs}
            </div>
            <button class="btn-load-art">LOAD TO CANVAS</button>
        </div>
    `;

    // Click handler to load this art back into the game
    const btn = msgDiv.querySelector('.btn-load-art');
    btn.onclick = () => {
        // Open the window locally
        document.querySelectorAll('.playground-overlay').forEach(el => el.style.display = 'none');
        document.getElementById('draw-playground').style.display = 'flex';
        
        // Launch game and load data
        this.playgrounds.launch('draw');
        
        // Small delay to allow init() to finish building the grid
        setTimeout(() => {
            if (this.playgrounds.activeGame) {
                this.playgrounds.activeGame.loadSnapshot(data.pixels, data.res);
            }
        }, 50);
    };

    logEl.appendChild(msgDiv);
    logEl.scrollTop = logEl.scrollHeight;
}

// ===== UI Rendering =====
  

  showQuestionPicker(questions, refreshesLeft) {
    const inputArea = document.getElementById('input-area');
    
    inputArea.innerHTML = `
      <div class="question-picker">
        <h3>Pick a question (${refreshesLeft} refreshes left)</h3>
        <div class="question-grid" id="question-grid">
          ${questions.map(q => `
            <div class="question-option" data-question-id="${q.id}">
              ${q.text}
            </div>
          `).join('')}
        </div>
        <div class="question-actions">
          <button class="btn btn-secondary" id="refresh-questions-btn" ${refreshesLeft <= 0 ? 'disabled' : ''}>
            ↻ REFRESH
          </button>
        </div>
      </div>
    `;

    // Add click handlers
    document.querySelectorAll('.question-option').forEach(el => {
      el.addEventListener('click', () => {
        this.selectQuestion(el.dataset.questionId);
      });
    });

    const refreshBtn = document.getElementById('refresh-questions-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        this.refreshQuestions();
      });
    }
  }


showWordBuilder(questionText) {
  const inputArea = document.getElementById('input-area');
  
  inputArea.innerHTML = `
    <div class="word-builder">
      <p class="question-label">${questionText}</p>
      
      <div class="answer-preview" id="answer-preview">
        ${this.wordBuilder.getAnswerHTML()}
      </div>
      
      <div class="word-controls">
        <input type="text" id="word-input" class="word-input-field" 
               placeholder="Type here..." autocomplete="off">
      </div>
      
      <div class="builder-hint">
        <span class="hint-icon">💡</span>
        <span class="hint-text">Space = add word | Click = add suggestion</span>
      </div>
      
      <div class="suggestions-grid" id="suggestions-grid"></div>
      
      <div class="builder-actions">
        <button class="btn btn-secondary" id="clear-answer-btn">CLEAR ALL</button>
        <button class="btn btn-primary" id="send-answer-btn">SEND ANSWER →</button>
      </div>
    </div>
  `;

  const input = document.getElementById('word-input');
  const grid = document.getElementById('suggestions-grid');

  input.focus();

  // ENHANCED SPACEBAR LOGIC
  input.addEventListener('input', (e) => {
    const val = e.target.value;
    
    // SPACEBAR DETECTION
    if (val.endsWith(' ')) {
      const wordToCommit = val.trim().toLowerCase();
      
      // Empty input - ignore
      if (!wordToCommit) {
        input.value = '';
        return;
      }
      
      // STRATEGY 1: Check if it's in current suggestions (dictionary word)
      const isDictionaryWord = this.wordBuilder.suggestions.includes(wordToCommit);
      
      if (isDictionaryWord) {
        // ✅ Dictionary word - add immediately
        this.wordBuilder.addWord(wordToCommit, 'dictionary');
        input.value = ''; 
        grid.innerHTML = ''; 
        this.wordBuilder.suggestions = [];
        this.updateWordBuilderUI();
        return;
      }
      
      // STRATEGY 2: Check if it's a reasonable custom word
      const isReasonable = this.wordBuilder.isReasonableCustomWord(wordToCommit);
      
      if (isReasonable) {
        // ✅ Allow as custom word
        this.wordBuilder.addWord(wordToCommit, 'custom');
        input.value = ''; 
        grid.innerHTML = ''; 
        this.wordBuilder.suggestions = [];
        this.updateWordBuilderUI();
        
        // Optional: Show brief tooltip
        this.showTooltip('Custom word added', 'info');
        return;
      }
      
      // STRATEGY 3: Unreasonable word - show error
      input.classList.add('error-shake');
      setTimeout(() => input.classList.remove('error-shake'), 300);
      
      // Show helpful message
      this.showTooltip('Word must be 2+ letters and contain only letters', 'error');
      return;
    }
    
    // NORMAL TYPING: Request suggestions
    if (val.length > 0) {
      this.socket.emit(this.EVENTS.GET_WORD_SUGGESTIONS, { prefix: val });
    } else {
      grid.innerHTML = '';
      this.wordBuilder.suggestions = [];
    }
  });

  // CLEAR BUTTON
  document.getElementById('clear-answer-btn').addEventListener('click', () => {
    this.wordBuilder.reset();
    this.updateWordBuilderUI();
    input.value = '';
    grid.innerHTML = '';
    input.focus();
  });

  // SEND BUTTON
  document.getElementById('send-answer-btn').addEventListener('click', () => {
    const text = this.wordBuilder.getAnswerText();
    if (text && text.length > 0) {
      this.submitResponse(text);
    } else {
      this.showTooltip('Please type an answer first', 'error');
    }
  });
}


updateWordBuilderUI() {
  const preview = document.getElementById('answer-preview');
  if (preview) {
    preview.innerHTML = this.wordBuilder.getAnswerHTML();
  }
}

showTooltip(message, type = 'info') {
  const existing = document.getElementById('word-builder-tooltip');
  if (existing) existing.remove();
  
  const tooltip = document.createElement('div');
  tooltip.id = 'word-builder-tooltip';
  tooltip.className = `tooltip tooltip-${type}`;
  tooltip.textContent = message;
  
  document.body.appendChild(tooltip);
  
  // Position near input
  const input = document.getElementById('word-input');
  if (input) {
    const rect = input.getBoundingClientRect();
    tooltip.style.position = 'fixed';
    tooltip.style.top = (rect.bottom + 10) + 'px';
    tooltip.style.left = rect.left + 'px';
  }
  
  // Auto-remove after 2 seconds
  setTimeout(() => {
    tooltip.classList.add('fade-out');
    setTimeout(() => tooltip.remove(), 300);
  }, 2000);
}


  showWaitingState(message) {
    const inputArea = document.getElementById('input-area');
    
    inputArea.innerHTML = `
      <div class="waiting-state">
        <p class="searching-text">${message}</p>
        <div class="loading-spinner"></div>
      </div>
    `;
  }

  setTurnIndicator(text) {
    document.getElementById('turn-indicator').textContent = text;
  }

updateConversationLog(log) {
    const logEl = document.getElementById('conversation-log');
    
    // Clear current log to prevent duplicates (or optimize this in future)
    logEl.innerHTML = '';

    log.forEach(entry => {
      let html = '';

      // TYPE: QUESTION
      if (entry.type === 'question') {
        html = `
          <div class="message question">
            <div class="message-label">Q: Stranger ${entry.userIndex === 0 ? 'A' : 'B'}</div>
            <div class="message-text">${entry.text}</div>
          </div>`;
      } 
      // TYPE: RESPONSE
      else if (entry.type === 'response') {
        html = `
          <div class="message response">
            <div class="message-label">A: Stranger ${entry.userIndex === 0 ? 'A' : 'B'}</div>
            <div class="message-text">${entry.text}</div>
          </div>`;
      }
      // TYPE: ART (NEW)
      else if (entry.type === 'art') {

        // Generate Mini Grid HTML
        // Note: entry.artData might be a string if coming from DB, or object if from Redis
        const art = typeof entry.artData === 'string' ? JSON.parse(entry.artData) : entry.artData;
        
        const pixelDivs = art.pixels.map(c => 
            `<div style="background-color:${c}"></div>`
        ).join('');

      let isMe = false ;
                // Strategy A: Use explicit index if server provided it
        if (this.currentMatch.yourIndex !== undefined) {
            isMe = entry.userIndex === this.currentMatch.yourIndex;
        } 
        // Strategy B: Use users array if available (Restored sessions)
        else if (this.currentMatch.users) {
            isMe = entry.userIndex === (this.currentMatch.users[0].sessionId === this.session.sessionId ? 0 : 1);
        }
        // Strategy C: Fallback (shouldn't happen, but prevents crash)
        else {
             console.warn("Could not determine user index for art card");
        }


        const label = isMe ? "YOU SHARED ART" : "STRANGER SHARED ART";

        html = `
        <div class="message system">
            <div class="art-card">
                <div class="art-header">🎨 ${label}</div>
                <div class="art-preview" style="
                    display: grid; 
                    grid-template-columns: repeat(${art.res}, 1fr); 
                    grid-template-rows: repeat(${art.res}, 1fr);
                ">
                    ${pixelDivs}
                </div>
                <button class="btn-load-art" data-art='${JSON.stringify(art)}'>LOAD TO CANVAS</button>
            </div>
        </div>`;
      }

      // Append to log
      if (html) {
          const div = document.createElement('div');
          div.innerHTML = html;
          
          // Re-attach Load listener for Art
          const loadBtn = div.querySelector('.btn-load-art');
          if (loadBtn) {
              loadBtn.onclick = (e) => {
                  const artData = JSON.parse(e.target.dataset.art);
                  this.loadArtToCanvas(artData);
              };
          }
          
          logEl.appendChild(div);
      }
    });

    logEl.scrollTop = logEl.scrollHeight;
  }

  // Helper method to open canvas
  loadArtToCanvas(artData) {
      document.querySelectorAll('.playground-overlay').forEach(el => el.style.display = 'none');
      document.getElementById('draw-playground').style.display = 'flex';
      
      this.playgrounds.launch('draw');
      
      setTimeout(() => {
          if (this.playgrounds.activeGame) {
              this.playgrounds.activeGame.loadSnapshot(artData.pixels, artData.res);
          }
      }, 50);
  }


  // ===== Actions =====

  selectQuestion(questionId) {
    this.socket.emit(this.EVENTS.SELECT_QUESTION, { questionId });
  }

  refreshQuestions() {
    this.socket.emit(this.EVENTS.REFRESH_QUESTIONS);
  }

  submitResponse(text) {
    this.socket.emit(this.EVENTS.SUBMIT_RESPONSE, { text });
  }

  exitChat() {
    if (confirm('Are you sure you want to exit this conversation?')) {
      this.socket.emit(this.EVENTS.EXIT_CONVERSATION);
      this.currentMatch = null;
      this.showScreen('main-menu');
    }
  }

  // ===== Reveal =====

  handleRevealAvailable() {
    const inputArea = document.getElementById('input-area');
    
    inputArea.innerHTML = `
      <div class="reveal-prompt">
        <h3>You've had a great conversation!</h3>
        <p>Want to reveal usernames and chat freely?</p>
        <p>Both players must agree.</p>
        <div class="reveal-actions">
          <button class="btn btn-primary" id="reveal-yes-btn">YES, REVEAL!</button>
          <button class="btn btn-secondary" id="reveal-no-btn">KEEP PLAYING ANONYMOUSLY</button>
        </div>
      </div>
    `;

    document.getElementById('reveal-yes-btn').addEventListener('click', () => {
      this.socket.emit(this.EVENTS.VOTE_REVEAL);
      this.showWaitingState('Waiting for other player...');
    });

    document.getElementById('reveal-no-btn').addEventListener('click', () => {
      this.socket.emit(this.EVENTS.CONTINUE_ANONYMOUS);
    });
  }

  handleRevealed(data) {
    alert(`Identities revealed!\nYou: ${data.yourName}\nThem: ${data.theirName}`);
    // In a full implementation, we'd show free text chat here
    this.showWaitingState('Free chat mode (not yet implemented)');
  }

  // ===== Match End =====

  handleMatchEnded(data) {
    alert('Conversation ended: ' + data.reason);
    this.currentMatch = null;
    this.showScreen('main-menu');
  }

  handlePartnerExited() {
    alert('Your partner has left the conversation.');
    this.currentMatch = null;
    this.showScreen('main-menu');
  }

  // ===== Leaderboard =====

  async showLeaderboard() {
    this.showScreen('leaderboard-screen');
    await this.loadQuestionLeaderboard();
  }

  async loadQuestionLeaderboard() {
    try {
      const response = await fetch('/api/leaderboard/questions?limit=50');
      const data = await response.json();
      
      const listEl = document.getElementById('questions-list');
      listEl.innerHTML = data.questions.map((q, i) => `
        <div class="leaderboard-item">
          <span class="leaderboard-rank">#${i + 1}</span> ${q.text}
          <div class="leaderboard-count">Asked ${q.usageCount} times</div>
        </div>
      `).join('');
    } catch (error) {
      console.error('Failed to load leaderboard:', error);
    }
  }

  switchTab(tab) {
    // Update tab buttons
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });

    // Update tab content
    document.querySelectorAll('.tab-content').forEach(content => {
      content.classList.toggle('active', content.id === `${tab}-leaderboard`);
    });

    // Load data if needed
    if (tab === 'assets') {
      // Load assets leaderboard (not yet implemented)
    }
  }

  // ===== Screen Management =====

  showScreen(screenId) {
    document.querySelectorAll('.screen').forEach(screen => {
      screen.classList.remove('active');
    });
    
    document.getElementById(screenId).classList.add('active');
    this.currentState = screenId;
  }
}


class WordBuilder {
  constructor() {
    this.completedWords = []; 
    this.suggestions = [];
  }

  addWord(word, type = 'dictionary') {
    if (!word) return;
    
    this.completedWords.push({
      text: word.trim(),
      type: type, // 'dictionary' | 'custom'
      timestamp: Date.now()
    });
  }

  showSuggestions(suggestions) {
    this.suggestions = suggestions || [];
    this.renderSuggestions();
  }

  renderSuggestions() {
    const grid = document.getElementById('suggestions-grid');
    if (!grid) return;

    if (this.suggestions.length === 0) {
      grid.innerHTML = ''; 
      return;
    }

    grid.innerHTML = this.suggestions.map(word => `
      <button class="suggestion-btn" data-word="${word}">
        ${word}
      </button>
    `).join('');

    // Attach listeners
    grid.querySelectorAll('.suggestion-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.addWord(btn.dataset.word, 'dictionary');
        
        // UI Cleanup
        const input = document.getElementById('word-input');
        if (input) {
          input.value = '';
          input.focus();
        }
        
        // Clear state
        this.suggestions = [];
        grid.innerHTML = '';
        
        // Update preview
        const preview = document.getElementById('answer-preview');
        if (preview) {
          preview.innerHTML = this.getAnswerHTML();
        }
      });
    });
  }

  getAnswerText() {
    return this.completedWords.map(w => w.text).join(' ');
  }

  getAnswerHTML() {
    if (this.completedWords.length === 0) {
      return '<span class="placeholder">Type your answer...</span>';
    }
    
    // Visual distinction for custom words
    return this.completedWords.map(w => {
      if (w.type === 'custom') {
        return `<span class="custom-word" title="Custom word">${w.text}</span>`;
      }
      return w.text;
    }).join(' ');
  }

  reset() {
    this.completedWords = [];
    this.suggestions = [];
  }

  // NEW: Validate if word is reasonable for custom addition
  isReasonableCustomWord(word) {
    // Minimum 2 characters
    if (word.length < 2) return false;
    
    // Maximum 30 characters
    if (word.length > 30) return false;
    
    // Only letters (no numbers, special chars)
    if (!/^[a-z]+$/i.test(word)) return false;
    
    // Not all same character (aaa, xxx)
    if (/^(.)\1+$/.test(word)) return false;
    
    // Not obvious keyboard mashing (asdfgh, qwerty)
    const keyboards = ['asdfgh', 'qwerty', 'zxcvbn'];
    if (keyboards.some(k => word.toLowerCase().includes(k))) return false;
    
    return true;
  }
}


// ===== Initialize Application =====
const app = new TouchBlueClient();
app.initialize();