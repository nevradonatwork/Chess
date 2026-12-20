import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Chess } from 'chess.js';
import { INTERACTIVE_DEPTH, INTERACTIVE_MOVETIME_MS } from './useStockfish';

// cburnett piece set (the lichess default) - see public/pieces/NOTICE.txt.
const pieceSrc = (color, type) => `${process.env.PUBLIC_URL}/pieces/${color}${type.toUpperCase()}.svg`;

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];

function formatScore(score) {
  if (score === null || score === undefined) return '—';
  if (typeof score === 'number') return `${score > 0 ? '+' : ''}${(score / 100).toFixed(2)}`;
  return score;
}

// The engine reports score from the side-to-move's own perspective (UCI
// convention), but an eval bar needs a perspective that stays stable as the
// turn flips each ply - otherwise it would flip direction every move even
// when nothing on the board changed. Normalizing to White's perspective
// (the usual chess.com/lichess convention) fixes that.
function normalizeScore(score, turn) {
  if (score === null || score === undefined) return null;
  if (typeof score === 'string') {
    const n = parseInt(score.slice(1), 10);
    return `M${turn === 'w' ? n : -n}`;
  }
  return turn === 'w' ? score : -score;
}

function evalBarPercent(score) {
  if (score === null || score === undefined) return 50;
  if (typeof score === 'string') return parseInt(score.slice(1), 10) >= 0 ? 97 : 3;
  const clamped = Math.max(-1000, Math.min(1000, score));
  return 50 + (clamped / 1000) * 45;
}

export default function AnalysisBoard({ initialFen, orientation, title, analyze, sfReady, onBack }) {
  const chessRef = useRef(null);
  if (!chessRef.current) chessRef.current = new Chess(initialFen);

  const [fen, setFen] = useState(chessRef.current.fen());
  const [selectedSquare, setSelectedSquare] = useState(null);
  const [legalTargets, setLegalTargets] = useState([]);
  const [thinking, setThinking] = useState(false);
  const [arrow, setArrow] = useState(null);
  const [score, setScore] = useState(null);
  const [lastMove, setLastMove] = useState(null);
  const [drag, setDrag] = useState(null);
  const boardGridRef = useRef(null);
  const justDraggedRef = useRef(false);

  const displayFiles = orientation === 'black' ? [...FILES].reverse() : FILES;
  const displayRanks = orientation === 'black' ? [...RANKS].reverse() : RANKS;

  const squareCoord = useCallback((square) => ({
    col: displayFiles.indexOf(square[0]),
    row: displayRanks.indexOf(square[1]),
  }), [displayFiles, displayRanks]);

  // Re-analyzed after every move (including undo/reset), since the board is
  // meant for trying moves and seeing the engine's response each time - not
  // just a one-off analysis of the imported game position.
  useEffect(() => {
    if (!sfReady) return;
    let cancelled = false;
    setThinking(true);
    analyze(fen, INTERACTIVE_DEPTH, INTERACTIVE_MOVETIME_MS).then((res) => {
      if (cancelled) return;
      setThinking(false);
      if (res.bestMove) {
        setArrow({ from: res.bestMove.slice(0, 2), to: res.bestMove.slice(2, 4) });
        setScore(res.score);
      } else {
        setArrow(null);
        setScore(null);
      }
    });
    return () => { cancelled = true; };
  }, [fen, analyze, sfReady]);

  const tryMove = (from, to) => {
    const moves = chessRef.current.moves({ square: from, verbose: true });
    const match = moves.find((m) => m.to === to);
    if (!match) return false;
    // Promotion defaults to queen - a simple, good-enough choice for an
    // analysis tool rather than prompting for every underpromotion.
    const result = chessRef.current.move({ from, to, promotion: match.promotion ? 'q' : undefined });
    return !!result;
  };

  const pointToSquare = useCallback((clientX, clientY) => {
    const rect = boardGridRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    if (relX < 0 || relY < 0 || relX >= rect.width || relY >= rect.height) return null;
    const col = Math.min(7, Math.max(0, Math.floor((relX / rect.width) * 8)));
    const row = Math.min(7, Math.max(0, Math.floor((relY / rect.height) * 8)));
    return `${displayFiles[col]}${displayRanks[row]}`;
  }, [displayFiles, displayRanks]);

  // Pointerdown only arms a potential drag - it doesn't select the square
  // yet. A plain tap (no real movement before pointerup) is left entirely to
  // the ordinary click handler below, so a single tap still behaves like the
  // existing tap-to-select/tap-to-move flow instead of the click that
  // follows every pointerdown immediately toggling the selection back off.
  const handlePieceDown = (e, square, piece) => {
    if (thinking || piece.color !== chessRef.current.turn()) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = boardGridRef.current.getBoundingClientRect();
    setDrag({ square, piece, x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, squareSize: rect.width / 8, moved: false });
  };

  const handlePieceMove = (e) => {
    const { clientX, clientY } = e;
    if (drag && !drag.moved && Math.hypot(clientX - drag.startX, clientY - drag.startY) > 6) {
      setSelectedSquare(drag.square);
      setLegalTargets(chessRef.current.moves({ square: drag.square, verbose: true }).map((m) => m.to));
    }
    setDrag((d) => {
      if (!d) return d;
      const moved = d.moved || Math.hypot(clientX - d.startX, clientY - d.startY) > 6;
      return { ...d, x: clientX, y: clientY, moved };
    });
  };

  const handlePieceUp = (e) => {
    const { clientX, clientY } = e;
    setDrag((d) => {
      if (!d) return null;
      if (d.moved) {
        justDraggedRef.current = true;
        const dest = pointToSquare(clientX, clientY);
        if (dest && dest !== d.square && legalTargets.includes(dest)) {
          const moved = tryMove(d.square, dest);
          if (moved) {
            setLastMove({ from: d.square, to: dest });
            setFen(chessRef.current.fen());
          }
        }
        setSelectedSquare(null);
        setLegalTargets([]);
      }
      return null;
    });
  };

  const onSquareClick = (square) => {
    if (justDraggedRef.current) {
      justDraggedRef.current = false;
      return;
    }
    if (thinking) return;
    if (selectedSquare) {
      if (square === selectedSquare) {
        setSelectedSquare(null);
        setLegalTargets([]);
        return;
      }
      if (legalTargets.includes(square)) {
        const from = selectedSquare;
        const moved = tryMove(from, square);
        setSelectedSquare(null);
        setLegalTargets([]);
        if (moved) {
          setLastMove({ from, to: square });
          setFen(chessRef.current.fen());
        }
        return;
      }
    }
    const piece = chessRef.current.get(square);
    if (piece && piece.color === chessRef.current.turn()) {
      setSelectedSquare(square);
      setLegalTargets(chessRef.current.moves({ square, verbose: true }).map((m) => m.to));
    } else {
      setSelectedSquare(null);
      setLegalTargets([]);
    }
  };

  const handleUndo = () => {
    if (thinking) return;
    chessRef.current.undo();
    const hist = chessRef.current.history({ verbose: true });
    const prev = hist[hist.length - 1];
    setLastMove(prev ? { from: prev.from, to: prev.to } : null);
    setSelectedSquare(null);
    setLegalTargets([]);
    setFen(chessRef.current.fen());
  };

  const handleReset = () => {
    if (thinking) return;
    chessRef.current.load(initialFen);
    setLastMove(null);
    setSelectedSquare(null);
    setLegalTargets([]);
    setFen(initialFen);
  };

  const turnLabel = chessRef.current.turn() === 'w' ? 'White' : 'Black';
  let statusLabel = `${turnLabel} to move`;
  if (chessRef.current.isCheckmate()) statusLabel = `Checkmate – ${turnLabel === 'White' ? 'Black' : 'White'} wins`;
  else if (chessRef.current.isDraw()) statusLabel = 'Draw';
  else if (chessRef.current.inCheck()) statusLabel = `${turnLabel} is in check`;

  const squares = [];
  displayRanks.forEach((rank) => displayFiles.forEach((file) => squares.push(`${file}${rank}`)));

  const turn = chessRef.current.turn();
  const normalizedScore = normalizeScore(score, turn);
  const barPercent = evalBarPercent(normalizedScore);

  return (
    <div className="analysis-board-view">
      <div className="analysis-board-header">
        <button className="back-btn" onClick={onBack}>← Back</button>
        <div className="analysis-board-title">{title}</div>
      </div>

      <div className="board-layout">
        <div className="board-wrap">
          <div className="board-grid" ref={boardGridRef}>
            {squares.map((square) => {
              const piece = chessRef.current.get(square);
              const fileIdx = FILES.indexOf(square[0]);
              const isLight = (fileIdx + parseInt(square[1], 10)) % 2 === 0;
              const isSelected = square === selectedSquare;
              const isTarget = legalTargets.includes(square);
              const isLastMove = lastMove && (square === lastMove.from || square === lastMove.to);
              const isDragSource = drag && drag.moved && drag.square === square;
              return (
                <div
                  key={square}
                  className={`board-square ${isLight ? 'light' : 'dark'} ${isSelected ? 'selected' : ''} ${isLastMove ? 'last-move' : ''}`}
                  onClick={() => onSquareClick(square)}
                >
                  {piece && (
                    <img
                      className={`piece ${isDragSource ? 'dragging-source' : ''}`}
                      src={pieceSrc(piece.color, piece.type)}
                      alt={`${piece.color}${piece.type}`}
                      draggable={false}
                      onPointerDown={(e) => handlePieceDown(e, square, piece)}
                      onPointerMove={handlePieceMove}
                      onPointerUp={handlePieceUp}
                    />
                  )}
                  {isTarget && <span className={`target-dot ${piece ? 'capture' : ''}`} />}
                </div>
              );
            })}
          </div>
          {drag && drag.moved && (
            <img
              className="piece dragging-ghost"
              src={pieceSrc(drag.piece.color, drag.piece.type)}
              alt=""
              style={{
                position: 'fixed',
                left: drag.x - drag.squareSize / 2,
                top: drag.y - drag.squareSize / 2,
                width: drag.squareSize,
                height: drag.squareSize,
              }}
            />
          )}
          <svg className="board-arrows" viewBox="0 0 8 8" preserveAspectRatio="none">
            <defs>
              <marker id="board-arrowhead" markerWidth="4" markerHeight="4" refX="2.4" refY="2" orient="auto">
                <path d="M0,0 L4,2 L0,4 Z" fill="rgba(96,165,250,0.95)" />
              </marker>
            </defs>
            {arrow && arrow.from !== arrow.to && (() => {
              const from = squareCoord(arrow.from);
              const to = squareCoord(arrow.to);
              return (
                <line
                  x1={from.col + 0.5} y1={from.row + 0.5}
                  x2={to.col + 0.5} y2={to.row + 0.5}
                  stroke="rgba(96,165,250,0.95)" strokeWidth="0.14"
                  strokeLinecap="round" markerEnd="url(#board-arrowhead)"
                />
              );
            })()}
          </svg>
        </div>

        <div className="rank-col">
          {displayRanks.map((r) => <span key={r}>{r}</span>)}
        </div>
        <div className="file-row">
          {displayFiles.map((f) => <span key={f}>{f}</span>)}
        </div>
      </div>

      <div className="analysis-board-actions">
        <button onClick={handleUndo} disabled={thinking || chessRef.current.history().length === 0}>↶ Undo</button>
        <button onClick={handleReset} disabled={thinking}>⟲ Reset to game position</button>
      </div>

      <div className="eval-bar-wrap">
        <div className="eval-bar-fill" style={{ width: `${barPercent}%` }} />
        <div className="eval-bar-label">{thinking && score === null ? '…' : formatScore(normalizedScore)}</div>
      </div>
      <div className="analysis-status">{thinking ? 'Engine thinking…' : statusLabel}</div>

      {!sfReady && <div className="warning-box">Engine not ready – moves won't be analyzed yet.</div>}
    </div>
  );
}
