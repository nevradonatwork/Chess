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

  const onSquareClick = (square) => {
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

  return (
    <div className="analysis-board-view">
      <div className="analysis-board-header">
        <button className="back-btn" onClick={onBack}>← Back</button>
        <div className="analysis-board-title">{title}</div>
      </div>

      <div className="analysis-eval-row">
        <div className={`analysis-eval-value ${typeof score === 'number' && score < 0 ? 'negative' : ''}`}>
          {thinking && score === null ? '…' : formatScore(score)}
        </div>
        <div className="analysis-status">{thinking ? 'Engine thinking…' : statusLabel}</div>
      </div>

      <div className="board-wrap">
        <div className="board-grid">
          {squares.map((square, i) => {
            const piece = chessRef.current.get(square);
            const fileIdx = FILES.indexOf(square[0]);
            const isLight = (fileIdx + parseInt(square[1], 10)) % 2 === 0;
            const isSelected = square === selectedSquare;
            const isTarget = legalTargets.includes(square);
            const isLastMove = lastMove && (square === lastMove.from || square === lastMove.to);
            const isLeftCol = i % 8 === 0;
            const isBottomRow = i >= 56;
            return (
              <div
                key={square}
                className={`board-square ${isLight ? 'light' : 'dark'} ${isSelected ? 'selected' : ''} ${isLastMove ? 'last-move' : ''}`}
                onClick={() => onSquareClick(square)}
              >
                {isLeftCol && <span className="coord coord-rank">{square[1]}</span>}
                {isBottomRow && <span className="coord coord-file">{square[0]}</span>}
                {piece && (
                  <img className="piece" src={pieceSrc(piece.color, piece.type)} alt={`${piece.color}${piece.type}`} draggable={false} />
                )}
                {isTarget && <span className={`target-dot ${piece ? 'capture' : ''}`} />}
              </div>
            );
          })}
        </div>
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

      <div className="analysis-board-actions">
        <button onClick={handleUndo} disabled={thinking || chessRef.current.history().length === 0}>↶ Undo</button>
        <button onClick={handleReset} disabled={thinking}>⟲ Reset to game position</button>
      </div>

      {!sfReady && <div className="warning-box">Engine not ready – moves won't be analyzed yet.</div>}
    </div>
  );
}
