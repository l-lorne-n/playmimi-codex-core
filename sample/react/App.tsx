import { useState, useCallback } from 'react';
import Game from './components/Game';
import './styles.css';

export default function App() {
  const [score, setScore] = useState(0);
  const [gameOver, setGameOver] = useState(false);
  const [running, setRunning] = useState(true);

  const handleScore = useCallback(() => {
    setScore((s) => s + 1);
  }, []);

  const handleGameOver = useCallback(() => {
    setGameOver(true);
    setRunning(false);
  }, []);

  const handleRestart = () => {
    setScore(0);
    setGameOver(false);
    setRunning(true);
  };

  return (
    <div className="app">
      <div className="hud">
        {gameOver ? `Game Over — Final Score: ${score}` : `Score: ${score}`}
      </div>
      <Game onScore={handleScore} onGameOver={handleGameOver} running={running} />
      {gameOver && (
        <button className="restart-btn" onClick={handleRestart}>
          Play Again
        </button>
      )}
    </div>
  );
}
