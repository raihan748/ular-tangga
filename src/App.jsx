import { useState, useEffect, useRef } from 'react';
import Peer from 'peerjs';
import './App.css';

const SNAKES = { 16: 6, 46: 25, 49: 11, 62: 19, 64: 60, 74: 53, 89: 68, 92: 88, 95: 75, 99: 80 };
const LADDERS = { 2: 38, 7: 14, 8: 31, 15: 26, 21: 42, 28: 84, 36: 44, 51: 67, 71: 91, 78: 98, 87: 94 };
const PLAYER_COLORS = ["#ef4444", "#3b82f6", "#22c55e", "#eab308", "#a855f7", "#ec4899"];

function generateShortId() {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function App() {
  // Connection state
  const [role, setRole] = useState('NONE'); // NONE, HOST, PLAYER
  const [myId, setMyId] = useState('');
  const [joinId, setJoinId] = useState('');
  const [isConnected, setIsConnected] = useState(false);
  
  // Game State
  const [gameState, setGameState] = useState('SETUP'); // SETUP, PLAYING, WON
  const [players, setPlayers] = useState([]);
  const [currentPlayer, setCurrentPlayer] = useState(0);
  const [diceRoll, setDiceRoll] = useState(null);
  const [message, setMessage] = useState('');

  // Refs for PeerJS
  const peerRef = useRef(null);
  const connectionsRef = useRef({}); // For host to store connections
  const hostConnectionRef = useRef(null); // For player to store host connection

  // --- HOST LOGIC ---
  const createHost = () => {
    const id = generateShortId();
    const peer = new Peer(id);
    peerRef.current = peer;

    peer.on('open', (id) => {
      setMyId(id);
      setRole('HOST');
      setGameState('SETUP');
      // Host is first player
      setPlayers([{ id: id, name: 'Host (Kamu)', position: 1, color: PLAYER_COLORS[0] }]);
    });

    peer.on('connection', (conn) => {
      conn.on('open', () => {
        // New player joined
        connectionsRef.current[conn.peer] = conn;
        
        setPlayers(prev => {
          const newPlayers = [...prev, {
            id: conn.peer,
            name: `Player ${prev.length + 1}`,
            position: 1,
            color: PLAYER_COLORS[prev.length % PLAYER_COLORS.length]
          }];
          broadcastState(newPlayers, 'SETUP', 0, null, `A new player joined! Total: ${newPlayers.length}`);
          return newPlayers;
        });

        conn.on('data', (data) => {
          if (data.action === 'ROLL') {
            handleRollDiceFromPeer(conn.peer);
          }
        });

        conn.on('close', () => {
          delete connectionsRef.current[conn.peer];
          // Simple handling: if player leaves during setup, we could remove them. 
          // For now, we'll keep it simple and just let the game continue.
        });
      });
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
    // Update local host state as well
    setPlayers(currentPlayers);
    setGameState(state);
    setCurrentPlayer(currentIdx);
    setDiceRoll(roll);
    setMessage(msg);
  };

  const hostStartGame = () => {
    if (players.length < 2) {
      alert("Tunggu minimal 1 pemain lagi buat main!");
      return;
    }
    broadcastState(players, 'PLAYING', 0, null, `Game Started! ${players[0].name}'s turn.`);
  };

  // --- PLAYER LOGIC ---
  const joinAsPlayer = () => {
    if (!joinId) return;
    const peer = new Peer();
    peerRef.current = peer;

    peer.on('open', (id) => {
      setMyId(id);
      setRole('PLAYER');
      const conn = peer.connect(joinId.toUpperCase());
      hostConnectionRef.current = conn;

      conn.on('open', () => {
        setIsConnected(true);
      });

      conn.on('data', (data) => {
        if (data.type === 'STATE_UPDATE') {
          setPlayers(data.players);
          setGameState(data.gameState);
          setCurrentPlayer(data.currentPlayer);
          setDiceRoll(data.diceRoll);
          setMessage(data.message);
        }
      });
      
      conn.on('close', () => {
        alert("Host terputus!");
        window.location.reload();
      });
    });
  };

  // --- GAMEPLAY LOGIC (Executed by Host) ---
  const processRoll = (rollerId) => {
    // Determine whose turn it is
    const rollerIdx = currentPlayer; 
    
    const roll = Math.floor(Math.random() * 6) + 1;
    let newPlayers = [...players];
    let currentP = { ...newPlayers[rollerIdx] };
    
    let newPos = currentP.position + roll;
    let turnMessage = `${currentP.name} rolled a ${roll}!`;

    if (newPos >= 100) {
      currentP.position = 100;
      newPlayers[rollerIdx] = currentP;
      broadcastState(newPlayers, 'WON', rollerIdx, roll, `${currentP.name} WINS!!! 🎉`);
      return;
    }

    if (SNAKES[newPos]) {
      turnMessage += ` Oh no! Snake bite down to ${SNAKES[newPos]}.`;
      newPos = SNAKES[newPos];
    } else if (LADDERS[newPos]) {
      turnMessage += ` Awesome! Ladder up to ${LADDERS[newPos]}.`;
      newPos = LADDERS[newPos];
    }

    currentP.position = newPos;
    newPlayers[rollerIdx] = currentP;

    const nextPlayer = (currentPlayer + 1) % newPlayers.length;
    turnMessage += ` Giliran ${newPlayers[nextPlayer].name}.`;

    broadcastState(newPlayers, 'PLAYING', nextPlayer, roll, turnMessage);
  };

  const handleRollDiceFromPeer = (peerId) => {
    if (gameState !== 'PLAYING') return;
    const expectedPlayerId = players[currentPlayer].id;
    if (peerId !== expectedPlayerId) return; // Not their turn!
    processRoll(peerId);
  };

  const localRollClick = () => {
    if (gameState !== 'PLAYING') return;
    const currentTurnPlayer = players[currentPlayer];
    if (currentTurnPlayer.id !== myId) return; // Not my turn
    
    if (role === 'HOST') {
      processRoll(myId);
    } else if (role === 'PLAYER') {
      hostConnectionRef.current.send({ action: 'ROLL' });
    }
  };


  // --- UI RENDERERS ---
  const renderBoard = () => {
    let board = [];
    for (let row = 9; row >= 0; row--) {
      let cells = [];
      let isEvenRow = (row % 2 === 0);
      
      for (let col = 0; col < 10; col++) {
        let cellNum;
        if (isEvenRow) {
          cellNum = row * 10 + col + 1;
        } else {
          cellNum = row * 10 + (9 - col) + 1;
        }

        let playersOnCell = players.filter(p => p.position === cellNum);

        cells.push(
          <div key={cellNum} className={`cell ${SNAKES[cellNum] ? 'snake' : ''} ${LADDERS[cellNum] ? 'ladder' : ''}`}>
            <span className="cell-num">{cellNum}</span>
            <div className="players-container">
              {playersOnCell.map(p => (
                <div key={p.id} className="player-token" style={{ backgroundColor: p.color }} title={p.name}></div>
              ))}
            </div>
            {SNAKES[cellNum] && <div className="indicator snake-dest">to {SNAKES[cellNum]}</div>}
            {LADDERS[cellNum] && <div className="indicator ladder-dest">to {LADDERS[cellNum]}</div>}
          </div>
        );
      }
      board.push(<div key={row} className="board-row">{cells}</div>);
    }
    return board;
  };

  if (role === 'NONE') {
    return (
      <div className="game-container center-content">
        <div className="setup-menu" style={{ maxWidth: '400px' }}>
          <h1 style={{ color: '#15803d', marginBottom: '10px' }}>Ular Tangga</h1>
          <p style={{ color: '#4b5563', marginBottom: '30px' }}>Main online via kode unik tanpa database!</p>
          
          <div className="menu-buttons">
            <button className="start-btn" onClick={createHost} style={{ width: '100%', marginBottom: '20px' }}>
              Create as Host
            </button>
            
            <div style={{ position: 'relative', textAlign: 'center', marginBottom: '20px' }}>
              <hr style={{ borderColor: '#e5e7eb', margin: '0' }} />
              <span style={{ position: 'absolute', top: '-10px', background: 'white', padding: '0 10px', left: '50%', transform: 'translateX(-50%)', color: '#9ca3af' }}>ATAU</span>
            </div>

            <div className="join-section" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <input 
                type="text" 
                placeholder="Masukkan Kode Host" 
                value={joinId} 
                onChange={(e) => setJoinId(e.target.value)}
                style={{ width: '100%', padding: '12px', fontSize: '1.2rem', textAlign: 'center' }}
              />
              <button className="roll-btn" onClick={joinAsPlayer} style={{ width: '100%' }}>
                Join as Player
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isMyTurn = players[currentPlayer]?.id === myId;

  return (
    <div className="game-container">
      <div className="billboard">
        <h1>Ular Tangga</h1>
        {role === 'HOST' && gameState === 'SETUP' && (
          <div className="room-info">
             <p>Bagikan Kode Ini Ke Teman:</p>
             <h2 className="room-code" style={{ fontSize: '3rem', margin: '10px 0', letterSpacing: '3px', color: '#2563eb' }}>{myId}</h2>
             <p style={{ fontWeight: 'bold' }}>Pemain tergabung: {players.length}</p>
             <button className="start-btn" onClick={hostStartGame} style={{ marginTop: '15px' }}>Mulai Game</button>
          </div>
        )}
        
        {role === 'PLAYER' && gameState === 'SETUP' && (
          <div className="room-info">
             <h2 style={{ color: isConnected ? '#22c55e' : '#eab308' }}>
               {isConnected ? "Berhasil Join!" : "Connecting..."}
             </h2>
             <p>Menunggu Host untuk memulai game...</p>
             <p style={{ fontWeight: 'bold' }}>Pemain tergabung: {players.length}</p>
          </div>
        )}

        {gameState !== 'SETUP' && (
          <>
            <p className="message">{message}</p>
            <div className="status-bar">
              <div className="current-turn" style={{ color: players[currentPlayer]?.color }}>
                Giliran: {players[currentPlayer]?.name} {isMyTurn ? "(Kamu)" : ""}
              </div>
              {diceRoll && <div className="dice-display">🎲 {diceRoll}</div>}
              {gameState === 'PLAYING' && (
                <button 
                  className="roll-btn" 
                  onClick={localRollClick} 
                  disabled={!isMyTurn} 
                  style={{ opacity: isMyTurn ? 1 : 0.5, cursor: isMyTurn ? 'pointer' : 'not-allowed' }}
                >
                  {isMyTurn ? "Roll Dice" : "Tunggu Giliran"}
                </button>
              )}
              {gameState === 'WON' && role === 'HOST' && (
                <button className="roll-btn" onClick={() => broadcastState(players.map(p => ({...p, position: 1})), 'SETUP', 0, null, '')}>
                  Play Again
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {(gameState === 'PLAYING' || gameState === 'WON') && (
        <div className="board">
          {renderBoard()}
        </div>
      )}
    </div>
  );
}

export default App;
