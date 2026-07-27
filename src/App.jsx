import { useState, useEffect, useRef } from 'react';
import Peer from 'peerjs';
import './App.css';

// Snakes and Ladders Mapping
const SNAKES = { 16: 6, 46: 25, 49: 11, 62: 19, 64: 60, 74: 53, 89: 68, 92: 88, 95: 75, 99: 80 };
const LADDERS = { 2: 38, 7: 14, 8: 31, 15: 26, 21: 42, 28: 84, 36: 44, 51: 67, 71: 91, 78: 98, 87: 94 };
const PLAYER_COLORS = ["#ef4444", "#3b82f6", "#22c55e", "#eab308", "#a855f7", "#ec4899"];

function generateShortId() {
  return Math.random().toString(36).substring(2, 7).toUpperCase();
}

// SPASIAL: Calculate center X, Y percentage for cell (1-100)
function getCellCenter(cellNum) {
  const row = Math.floor((cellNum - 1) / 10);
  const col = (row % 2 === 0) ? ((cellNum - 1) % 10) : (9 - ((cellNum - 1) % 10));
  const x = col * 10 + 5;
  const y = (9 - row) * 10 + 5;
  return { x, y };
}

function App() {
  // Connection state: NONE, HOST, PLAYER, LOCAL
  const [role, setRole] = useState('NONE'); 
  const [myId, setMyId] = useState('');
  const [joinId, setJoinId] = useState('');
  const [isConnected, setIsConnected] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  
  // Game State
  const [gameState, setGameState] = useState('SETUP'); // SETUP, PLAYING, WON
  const [localPlayerCount, setLocalPlayerCount] = useState(2);
  const [players, setPlayers] = useState([]);
  const [currentPlayer, setCurrentPlayer] = useState(0);
  const [diceRoll, setDiceRoll] = useState(null);
  const [isRolling, setIsRolling] = useState(false);
  const [message, setMessage] = useState('');

  // LOGIKA: Refs to ALWAYS keep latest state in async callbacks & event listeners (Prevents Stale Closure Bugs)
  const playersRef = useRef([]);
  const currentPlayerRef = useRef(0);
  const gameStateRef = useRef('SETUP');
  const isRollingRef = useRef(false);

  // Sync refs whenever state changes
  const updatePlayers = (val) => {
    playersRef.current = val;
    setPlayers(val);
  };

  const updateCurrentPlayer = (val) => {
    currentPlayerRef.current = val;
    setCurrentPlayer(val);
  };

  const updateGameState = (val) => {
    gameStateRef.current = val;
    setGameState(val);
  };

  const updateIsRolling = (val) => {
    isRollingRef.current = val;
    setIsRolling(val);
  };

  // Refs for PeerJS
  const peerRef = useRef(null);
  const connectionsRef = useRef({});
  const hostConnectionRef = useRef(null);

  // Clean up Peer on unmount
  useEffect(() => {
    return () => {
      if (peerRef.current) {
        peerRef.current.destroy();
      }
    };
  }, []);

  // --- LOGIKA: LOCAL MULTIPLAYER (1 DEVICE) ---
  const startLocalGame = () => {
    const newPlayers = Array.from({ length: localPlayerCount }, (_, i) => ({
      id: `local-${i}`,
      name: `Pemain ${i + 1}`,
      position: 1,
      color: PLAYER_COLORS[i % PLAYER_COLORS.length]
    }));
    setRole('LOCAL');
    updatePlayers(newPlayers);
    updateCurrentPlayer(0);
    setDiceRoll(null);
    setMessage(`Game Lokal Dimulai! Giliran ${newPlayers[0].name}.`);
    updateGameState('PLAYING');
  };

  // --- LOGIKA: HOST ONLINE ---
  const createHost = () => {
    setConnectionError('');
    const id = generateShortId();
    const peer = new Peer(id);
    peerRef.current = peer;

    peer.on('open', (assignedId) => {
      setMyId(assignedId);
      setRole('HOST');
      updateGameState('SETUP');
      const initialHostPlayer = [{ id: assignedId, name: 'Host (Kamu)', position: 1, color: PLAYER_COLORS[0] }];
      updatePlayers(initialHostPlayer);
    });

    peer.on('connection', (conn) => {
      conn.on('open', () => {
        connectionsRef.current[conn.peer] = conn;
        
        const currentList = playersRef.current;
        const newPlayers = [...currentList, {
          id: conn.peer,
          name: `Pemain ${currentList.length + 1}`,
          position: 1,
          color: PLAYER_COLORS[currentList.length % PLAYER_COLORS.length]
        }];
        
        broadcastState(newPlayers, 'SETUP', 0, null, `Pemain baru bergabung! Total: ${newPlayers.length}`);

        conn.on('data', (data) => {
          if (data.action === 'ROLL') {
            handleRollDiceFromPeer(conn.peer);
          }
        });

        conn.on('close', () => {
          delete connectionsRef.current[conn.peer];
          const filtered = playersRef.current.filter(p => p.id !== conn.peer);
          broadcastState(filtered, gameStateRef.current, 0, null, `Pemain terputus! Sisa pemain: ${filtered.length}`);
        });
      });
    });

    peer.on('error', (err) => {
      setConnectionError(`Gagal membuat room: ${err.message}`);
      setRole('NONE');
    });
  };

  const broadcastState = (currentPlayers, state, currentIdx, roll, msg) => {
    const payload = {
      type: 'STATE_UPDATE',
      players: currentPlayers,
      gameState: state,
      currentPlayer: currentIdx,
      diceRoll: roll,
      message: msg
    };
    Object.values(connectionsRef.current).forEach(conn => {
      if (conn.open) {
        conn.send(payload);
      }
    });
    updatePlayers(currentPlayers);
    updateGameState(state);
    updateCurrentPlayer(currentIdx);
    setDiceRoll(roll);
    setMessage(msg);
  };

  const hostStartGame = () => {
    if (playersRef.current.length < 2) {
      alert("Tunggu minimal 1 pemain lagi untuk mulai!");
      return;
    }
    broadcastState(playersRef.current, 'PLAYING', 0, null, `Game Dimulai! Giliran ${playersRef.current[0].name}.`);
  };

  // --- LOGIKA: JOIN PLAYER ONLINE ---
  const joinAsPlayer = () => {
    if (!joinId.trim()) {
      setConnectionError('Masukkan kode room dulu!');
      return;
    }
    setConnectionError('');
    const peer = new Peer();
    peerRef.current = peer;

    peer.on('open', (id) => {
      setMyId(id);
      setRole('PLAYER');
      const targetCode = joinId.trim().toUpperCase();
      const conn = peer.connect(targetCode);
      hostConnectionRef.current = conn;

      conn.on('open', () => {
        setIsConnected(true);
      });

      conn.on('data', (data) => {
        if (data.type === 'STATE_UPDATE') {
          updatePlayers(data.players);
          updateGameState(data.gameState);
          updateCurrentPlayer(data.currentPlayer);
          setDiceRoll(data.diceRoll);
          setMessage(data.message);
        }
      });
      
      conn.on('close', () => {
        alert("Koneksi ke Host terputus!");
        setRole('NONE');
      });
    });

    peer.on('error', (err) => {
      setConnectionError(`Gagal join: Kode "${joinId}" tidak ditemukan atau offline.`);
      setRole('NONE');
    });
  };

  // --- NUMERIK & LOGIKA: GAMEPLAY ENGINE (USES REFS FOR ACCURACY) ---
  const processRoll = (rollerIdx) => {
    if (isRollingRef.current) return;
    updateIsRolling(true);
    let animCount = 0;
    
    // NUMERIK: Rapid rolling animation
    const interval = setInterval(() => {
      setDiceRoll(Math.floor(Math.random() * 6) + 1);
      animCount++;

      if (animCount > 6) {
        clearInterval(interval);
        
        const finalRoll = Math.floor(Math.random() * 6) + 1;
        setDiceRoll(finalRoll);
        updateIsRolling(false);

        // Read ALWAYS from latest ref
        let currentPlayers = [...playersRef.current];
        let currentP = { ...currentPlayers[rollerIdx] };
        let startPos = currentP.position;
        let targetPos = startPos + finalRoll;
        let turnMessage = `${currentP.name} melempar dadu: ${finalRoll}!`;

        // NUMERIK & LOGIKA: Exact Landing & Bounce Back Rule
        if (targetPos > 100) {
          const bounce = targetPos - 100;
          targetPos = 100 - bounce;
          turnMessage += ` (Melebihi 100, membalik ke ${targetPos})`;
        }

        if (targetPos === 100) {
          currentP.position = 100;
          currentPlayers[rollerIdx] = currentP;
          const winMsg = `🎉 ${currentP.name} MENANG DAN MENCAPAI KOTAK 100! 🎉`;
          if (role === 'LOCAL') {
            updatePlayers(currentPlayers);
            updateGameState('WON');
            setMessage(winMsg);
          } else {
            broadcastState(currentPlayers, 'WON', rollerIdx, finalRoll, winMsg);
          }
          return;
        }

        // SPASIAL: Check Snake or Ladder
        if (SNAKES[targetPos]) {
          const dest = SNAKES[targetPos];
          turnMessage += ` 🐍 Ouch! Tergigit ular di ${targetPos}, turun ke ${dest}.`;
          targetPos = dest;
        } else if (LADDERS[targetPos]) {
          const dest = LADDERS[targetPos];
          turnMessage += ` 🪜 Hore! Menemukan tangga di ${targetPos}, naik ke ${dest}.`;
          targetPos = dest;
        }

        currentP.position = targetPos;
        currentPlayers[rollerIdx] = currentP;

        const nextPlayerIdx = (rollerIdx + 1) % currentPlayers.length;
        turnMessage += ` Sekarang giliran ${currentPlayers[nextPlayerIdx].name}.`;

        if (role === 'LOCAL') {
          updatePlayers(currentPlayers);
          updateCurrentPlayer(nextPlayerIdx);
          setMessage(turnMessage);
        } else {
          broadcastState(currentPlayers, 'PLAYING', nextPlayerIdx, finalRoll, turnMessage);
        }
      }
    }, 60);
  };

  const handleRollDiceFromPeer = (peerId) => {
    if (gameStateRef.current !== 'PLAYING' || isRollingRef.current) return;
    const currentTurnPlayer = playersRef.current[currentPlayerRef.current];
    if (!currentTurnPlayer || peerId !== currentTurnPlayer.id) return; 
    processRoll(currentPlayerRef.current);
  };

  const handleRollClick = () => {
    if (gameStateRef.current !== 'PLAYING' || isRollingRef.current) return;
    
    if (role === 'LOCAL') {
      processRoll(currentPlayerRef.current);
    } else if (role === 'HOST') {
      const currentTurnPlayer = playersRef.current[currentPlayerRef.current];
      if (currentTurnPlayer && currentTurnPlayer.id === myId) {
        processRoll(currentPlayerRef.current);
      }
    } else if (role === 'PLAYER') {
      const currentTurnPlayer = playersRef.current[currentPlayerRef.current];
      if (currentTurnPlayer && currentTurnPlayer.id === myId) {
        hostConnectionRef.current.send({ action: 'ROLL' });
      }
    }
  };

  // SPASIAL: Render SVG lines for Snakes and Ladders
  const renderSvgOverlay = () => {
    return (
      <svg className="board-svg-overlay" viewBox="0 0 100 100" preserveAspectRatio="none">
        {/* Draw Ladders (Green) */}
        {Object.entries(LADDERS).map(([start, end]) => {
          const p1 = getCellCenter(Number(start));
          const p2 = getCellCenter(Number(end));
          return (
            <g key={`ladder-${start}`}>
              <line x1={`${p1.x}%`} y1={`${p1.y}%`} x2={`${p2.x}%`} y2={`${p2.y}%`} className="svg-ladder-line" />
              <circle cx={`${p1.x}%`} cy={`${p1.y}%`} r="1.5" fill="#16a34a" />
              <circle cx={`${p2.x}%`} cy={`${p2.y}%`} r="2" fill="#15803d" />
            </g>
          );
        })}
        {/* Draw Snakes (Red Curves) */}
        {Object.entries(SNAKES).map(([start, end]) => {
          const p1 = getCellCenter(Number(start));
          const p2 = getCellCenter(Number(end));
          return (
            <g key={`snake-${start}`}>
              <line x1={`${p1.x}%`} y1={`${p1.y}%`} x2={`${p2.x}%`} y2={`${p2.y}%`} className="svg-snake-line" />
              <circle cx={`${p1.x}%`} cy={`${p1.y}%`} r="2.5" fill="#dc2626" />
              <circle cx={`${p2.x}%`} cy={`${p2.y}%`} r="1.5" fill="#991b1b" />
            </g>
          );
        })}
      </svg>
    );
  };

  // SPASIAL: Render 10x10 Grid Board
  const renderBoard = () => {
    let board = [];
    for (let row = 9; row >= 0; row--) {
      let cells = [];
      let isEvenRow = (row % 2 === 0);
      
      for (let col = 0; col < 10; col++) {
        let cellNum = isEvenRow ? (row * 10 + col + 1) : (row * 10 + (9 - col) + 1);
        let playersOnCell = players.filter(p => p.position === cellNum);

        cells.push(
          <div key={cellNum} className={`cell ${SNAKES[cellNum] ? 'snake' : ''} ${LADDERS[cellNum] ? 'ladder' : ''}`}>
            <span className="cell-num">{cellNum}</span>
            <div className="players-container">
              {playersOnCell.map(p => (
                <div 
                  key={p.id} 
                  className="player-token" 
                  style={{ backgroundColor: p.color }} 
                  title={`${p.name} (Kotak ${p.position})`}
                ></div>
              ))}
            </div>
          </div>
        );
      }
      board.push(<div key={row} className="board-row">{cells}</div>);
    }
    return board;
  };

  // MAIN MENU SCREEN
  if (role === 'NONE') {
    return (
      <div className="game-container center-content">
        <div className="setup-menu main-card">
          <h1 className="title-logo">🎲 ULAR TANGGA</h1>
          <p className="subtitle">Persiapan Coding: Penalaran Logika, Spasial & Numerik</p>
          
          {connectionError && <div className="error-alert">{connectionError}</div>}

          <div className="menu-options">
            {/* OPTION 1: LOCAL PLAY */}
            <div className="mode-box">
              <h3>📱 Main 1 HP / Lokal</h3>
              <div className="input-group">
                <label>Jumlah Pemain:</label>
                <select value={localPlayerCount} onChange={e => setLocalPlayerCount(Number(e.target.value))}>
                  <option value={2}>2 Pemain</option>
                  <option value={3}>3 Pemain</option>
                  <option value={4}>4 Pemain</option>
                </select>
              </div>
              <button className="start-btn primary" onClick={startLocalGame}>Main Lokal</button>
            </div>

            <div className="divider"><span>ATAU ONLINE MULTIPLAYER</span></div>

            {/* OPTION 2: HOST / JOIN ONLINE */}
            <div className="mode-box online">
              <button className="start-btn secondary" onClick={createHost}>
                🌐 Buat Room (Host)
              </button>
              
              <div className="join-form">
                <input 
                  type="text" 
                  placeholder="Kode Room (misal: A5X9B)" 
                  value={joinId} 
                  onChange={(e) => setJoinId(e.target.value.toUpperCase())}
                  maxLength={6}
                />
                <button className="roll-btn" onClick={joinAsPlayer}>
                  Join Room
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isMyTurn = (role === 'LOCAL') || (players[currentPlayer]?.id === myId);

  return (
    <div className="game-container">
      {/* BILLBOARD TOP HEADER */}
      <div className="billboard">
        <div className="header-row">
          <h1>🐍 ULAR TANGGA 🪜</h1>
          <button className="reset-btn" onClick={() => setRole('NONE')}>⬅ Menu Utama</button>
        </div>

        {/* HOST WAITING LOBBY */}
        {role === 'HOST' && gameState === 'SETUP' && (
          <div className="lobby-box">
             <p>Bagikan Kode Unik Ini ke Teman:</p>
             <h2 className="room-code">{myId}</h2>
             <p className="player-count-tag">Pemain Tergabung: {players.length}</p>
             <ul className="lobby-player-list">
               {players.map(p => (
                 <li key={p.id} style={{ color: p.color }}>● {p.name}</li>
               ))}
             </ul>
             <button className="start-btn primary" onClick={hostStartGame}>Mulai Game Online</button>
          </div>
        )}
        
        {/* PLAYER WAITING LOBBY */}
        {role === 'PLAYER' && gameState === 'SETUP' && (
          <div className="lobby-box">
             <h2 style={{ color: isConnected ? '#16a34a' : '#d97706' }}>
               {isConnected ? "✓ Terhubung ke Room!" : "Menghubungkan..."}
             </h2>
             <p>Menunggu Host menekan tombol mulai...</p>
             <p className="player-count-tag">Pemain Tergabung: {players.length}</p>
          </div>
        )}

        {/* PLAYING & WON BILLBOARD STATUS */}
        {gameState !== 'SETUP' && (
          <>
            <p className="message">{message}</p>
            <div className="status-bar">
              <div className="current-turn" style={{ color: players[currentPlayer]?.color }}>
                Turn: <strong>{players[currentPlayer]?.name}</strong> {isMyTurn ? "(Kamu)" : ""}
              </div>
              
              <div className="dice-container">
                {diceRoll && <div className={`dice-display ${isRolling ? 'rolling' : ''}`}>🎲 {diceRoll}</div>}
              </div>

              {gameState === 'PLAYING' && (
                <button 
                  className="roll-btn" 
                  onClick={handleRollClick} 
                  disabled={!isMyTurn || isRolling} 
                  style={{ 
                    opacity: (isMyTurn && !isRolling) ? 1 : 0.5, 
                    cursor: (isMyTurn && !isRolling) ? 'pointer' : 'not-allowed' 
                  }}
                >
                  {isRolling ? "Kocok..." : isMyTurn ? "Roll Dadu 🎲" : "Tunggu Giliran"}
                </button>
              )}

              {gameState === 'WON' && (
                <button className="start-btn primary" onClick={() => {
                  if (role === 'LOCAL') startLocalGame();
                  else if (role === 'HOST') broadcastState(players.map(p => ({...p, position: 1})), 'PLAYING', 0, null, 'Game Baru Dimulai!');
                }}>
                  Main Lagi 🔄
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {/* SPASIAL: BOARD GRID & SVG OVERLAY */}
      {(gameState === 'PLAYING' || gameState === 'WON') && (
        <div className="board-wrapper">
          <div className="board">
            {renderBoard()}
            {renderSvgOverlay()}
          </div>

          {/* NUMERIK: REAL-TIME PLAYER PROGRESS BILLBOARD */}
          <div className="leaderboard-panel">
            <h3>📊 Posisi Pemain</h3>
            {players.map((p, idx) => (
              <div key={p.id} className={`leader-card ${idx === currentPlayer ? 'active-turn' : ''}`}>
                <span className="dot" style={{ backgroundColor: p.color }}></span>
                <span className="p-name">{p.name}</span>
                <span className="p-pos">Kotak {p.position} / 100</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
