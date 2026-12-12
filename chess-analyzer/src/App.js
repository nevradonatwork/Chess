import React, { useState, useCallback, useRef, useEffect } from 'react';
import './App.css';
import { fetchOngoingGames, parsePgn } from './chesscomApi';
import { useStockfish, uciMovesToSan, fenFromPgn } from './useStockfish';
import { logError, getErrorLog, downloadErrorLog } from './errorLog';
import AnalysisBoard from './AnalysisBoard';

const DEFAULT_USERNAME = 'nevradonat';

function MoveList({ moves }) {
  if (!moves || moves.length === 0) return null;
  const pairs = [];
  for (let i = 0; i < moves.length; i += 2) {
    pairs.push({ num: pairs.length + 1, w: moves[i], b: moves[i + 1] });
  }
  return (
    <div className="move-table">
      {pairs.map((p) => (
        <div key={p.num} className="move-row">
          <span className="move-num">{p.num}.</span>
          <span className="move-white">{p.w}</span>
          <span className="move-black">{p.b || ''}</span>
        </div>
      ))}
    </div>
  );
}

function GameCard({ result, onAnalyze }) {
  const { white, black, moves, isMyTurn, myColor, analysis, game } = result;
  const [copied, setCopied] = useState(false);
  const timeClass = game.time_class;
  const timeLabel = timeClass === 'daily' ? '📅 Daily'
    : timeClass === 'rapid'  ? '⏱ Rapid'
    : timeClass === 'blitz'  ? '⚡ Blitz'
    : timeClass === 'bullet' ? '🔫 Bullet'
    : timeClass ? timeClass.charAt(0).toUpperCase() + timeClass.slice(1) : '';

  const handleCopy = () => {
    navigator.clipboard.writeText(moves || '').then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className={`game-card ${isMyTurn ? 'my-turn' : ''}`}>
      <div className="game-header">
        <div className="game-header-top">
          <div className="game-title">
            <span className="player-name">{white}</span>
            <span className="vs">vs</span>
            <span className="player-name">{black}</span>
          </div>
        </div>
        <div className="game-meta">
          {timeLabel && <span className="time-class-badge">{timeLabel}</span>}
          <span className="my-color">{myColor === 'white' ? '♙ White' : '♟ Black'}</span>
          <span className={`turn-badge ${isMyTurn ? 'your-turn' : 'waiting'}`}>
            {isMyTurn ? '🎯 Your turn!' : `⏳ ${myColor === 'white' ? black : white}'s turn`}
          </span>
        </div>
      </div>

      <div className="pgn-section">
        <div className="pgn-section-header">
          <div className="section-label">Moves so far</div>
          <div className="pgn-header-actions">
            <button className="copy-pgn-btn analyze-btn" onClick={() => onAnalyze(result)} title="Analyze on a board">
              ♞ Analyze
            </button>
            <button className={`copy-pgn-btn ${copied ? 'copied' : ''}`} onClick={handleCopy} title="Copy notation">
              {copied ? '✓ Copied' : '📋 Copy'}
            </button>
          </div>
        </div>
        <div className="pgn-text pgn-scrollable">{moves || '(game just started)'}</div>
      </div>

      {!analysis && (
        <div className="inline-analyzing">
          <span className="spinner-sm">♟</span> Analyzing…
        </div>
      )}

      {analysis && analysis.error && (
        <div className="error-box">{analysis.error}</div>
      )}

      {analysis && !analysis.error && analysis.warning && (
        <div className="warning-box">{analysis.warning}</div>
      )}

      {analysis && !analysis.error && (
        <div className="inline-analysis">
          <div className="best-move-box">
            <div className="best-move-label">⭐ Best next move</div>
            <div className="best-move-value">{analysis.bestMoveSan || analysis.bestMove || '—'}</div>
            {analysis.score !== null && (
              <div className="score-label">
                Eval:{' '}
                {typeof analysis.score === 'number'
                  ? `${analysis.score > 0 ? '+' : ''}${(analysis.score / 100).toFixed(2)}`
                  : analysis.score}
              </div>
            )}
          </div>

          {analysis.continuationSan && analysis.continuationSan.length > 0 && (
            <div className="continuation-section">
              <div className="section-label">📋 Recommended line</div>
              <MoveList moves={analysis.continuationSan} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [input, setInput] = useState(DEFAULT_USERNAME);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [gameResults, setGameResults] = useState([]);
  const [username, setUsername] = useState('');
  const [activeAnalysis, setActiveAnalysis] = useState(null);

  const { ready: sfReady, error: sfError, analyze } = useStockfish();
  const sfReadyRef = useRef(sfReady);
  sfReadyRef.current = sfReady;
  const autoLoaded = useRef(false);
  const [logCount, setLogCount] = useState(() => getErrorLog().length);
  const logAndCount = useCallback((context, error) => {
    logError(context, error);
    setLogCount(getErrorLog().length);
  }, []);

  // useStockfish logs engine errors internally (it has no access to this
  // component's log-count state); pick those up whenever they change.
  useEffect(() => {
    if (sfError) setLogCount(getErrorLog().length);
  }, [sfError]);

  const runAnalysis = useCallback(async (entries, analyze) => {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const { fen: derivedFen, complete } = fenFromPgn(entry.game.pgn);
      let currentFen = derivedFen;
      if (!currentFen) {
        currentFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
      }

      let analysis = {
        bestMove: null,
        bestMoveSan: null,
        continuationSan: [],
        score: null,
        error: null,
        warning: complete ? null : 'Could not parse this game\'s move list – analysis may be based on the wrong position.',
      };

      if (!sfReadyRef.current) {
        analysis.error = 'Engine not ready – try refreshing.';
      } else {
        try {
          const res = await analyze(currentFen);
          if (!res.bestMove) {
            // analyze() resolves with a null bestMove (rather than
            // rejecting) when the engine crashed or timed out mid-search
            // before it ever produced a usable line - that's not "no good
            // move found", so say so instead of silently showing a blank
            // "—" eval.
            analysis.error = 'Engine analysis failed (it may have crashed or timed out) – try again.';
          } else if (res.partial && !analysis.warning) {
            // The engine crashed/restarted mid-search but had already
            // reported a line at some depth - a restarted engine can't
            // resume the exact interrupted search, so this is the deepest
            // real result available rather than the full requested depth.
            analysis.warning = `Engine restarted during analysis – showing the best line found at depth ${res.depthReached} instead of the full depth ${res.targetDepth}.`;
          }
          analysis.bestMove = res.bestMove;
          analysis.score = res.score;

          if (res.pvMoves && res.pvMoves.length > 0) {
            const { Chess } = await import('chess.js');
            const chess = new Chess(currentFen);
            const from = res.bestMove?.slice(0, 2);
            const to = res.bestMove?.slice(2, 4);
            const promo = res.bestMove?.length === 5 ? res.bestMove[4] : undefined;
            if (from && to) {
              const m = chess.move({ from, to, promotion: promo });
              if (m) analysis.bestMoveSan = m.san;
            }
            analysis.continuationSan = uciMovesToSan(currentFen, res.pvMoves);
          }
        } catch (e) {
          logAndCount(`analyze:${entry.game.url}`, e);
          analysis.error = `Analysis failed: ${e.message}`;
        }
      }

      setGameResults(prev => prev.map((r, idx) => idx === i ? { ...r, analysis } : r));
    }
  }, [logAndCount]);

  const handleFetch = useCallback(async () => {
    const raw = input.trim();
    if (!raw) return;
    setFetchError('');
    setGameResults([]);
    setLoading(true);
    try {
      const { games: fetched, username: clean } = await fetchOngoingGames(raw);
      setUsername(clean);
      if (fetched.length === 0) {
        setFetchError('No ongoing games found for this account.');
        return;
      }

      const entries = fetched.map(game => {
        const { white, black } = parsePgn(game.pgn);
        const isWhite = white.toLowerCase() === clean.toLowerCase();
        const myColor = isWhite ? 'white' : 'black';
        const isMyTurn = game.turn === myColor;
        return { game, white, black, moves: parsePgn(game.pgn).moves, isWhite, myColor, isMyTurn, analysis: null };
      }).sort((a, b) => (b.isMyTurn ? 1 : 0) - (a.isMyTurn ? 1 : 0));

      setGameResults(entries);
      runAnalysis(entries, analyze);
    } catch (e) {
      // Only show messages we deliberately raised (chesscomApi.js marks
      // those with isAppError). Anything else is an unexpected browser or
      // library error whose raw text isn't useful to a user, so log it for
      // debugging and show one consistent, actionable message instead.
      logAndCount('fetchOngoingGames', e);
      setFetchError(e.isAppError
        ? e.message
        : 'Could not load games from chess.com – check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [input, analyze, runAnalysis, logAndCount]);

  const handleAnalyzeGame = useCallback((result) => {
    const { fen: derivedFen } = fenFromPgn(result.game.pgn);
    const fen = derivedFen || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    setActiveAnalysis({ fen, orientation: result.myColor, title: `${result.white} vs ${result.black}` });
  }, []);

  useEffect(() => {
    if (sfReady && !autoLoaded.current) {
      autoLoaded.current = true;
      handleFetch();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sfReady]);

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-content">
          <span className="header-icon">♟</span>
          <h1 className="app-title">Chess Analyzer</h1>
        </div>
        <div className={`sf-status ${sfReady ? 'ready' : sfError ? 'error' : 'loading'}`}>
          {sfReady ? '● Engine ready' : sfError ? '● Engine error' : '● Loading…'}
        </div>
      </header>

      <main className="app-main">
        {activeAnalysis ? (
          <AnalysisBoard
            initialFen={activeAnalysis.fen}
            orientation={activeAnalysis.orientation}
            title={activeAnalysis.title}
            analyze={analyze}
            sfReady={sfReady}
            onBack={() => setActiveAnalysis(null)}
          />
        ) : (
          <>
            <div className="search-section">
              <label className="search-label">Enter your chess.com username</label>
              <div className="search-row">
                <input
                  className="search-input"
                  type="text"
                  placeholder="e.g. nevradonat"
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleFetch()}
                />
                <button
                  className="search-btn"
                  onClick={handleFetch}
                  disabled={loading || !input.trim()}
                >
                  {loading ? '⏳' : '🔎'}
                </button>
              </div>
              {fetchError && <div className="fetch-error">{fetchError}</div>}
            </div>

            {gameResults.length > 0 && (
              <div className="games-section">
                <div className="games-count">
                  {gameResults.length} ongoing game{gameResults.length > 1 ? 's' : ''} for <strong>{username}</strong>
                </div>
                {gameResults.map((result, i) => (
                  <GameCard key={result.game.url || i} result={result} onAnalyze={handleAnalyzeGame} />
                ))}
              </div>
            )}
          </>
        )}

        <button className="error-log-link" onClick={downloadErrorLog}>
          🐞 Download error log ({logCount})
        </button>
      </main>
    </div>
  );
}
