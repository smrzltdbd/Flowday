import { calcMetrics } from '../lib/engine.js';

export default function BiometricPreview({ profile }) {
  const metrics = calcMetrics(profile);
  return (
    <div className="glass-soft biometric-preview" aria-live="polite" aria-label="Live biometric estimates">
      <div><small>BMR</small><b>{metrics.bmr.toLocaleString()} <span>kcal</span></b></div>
      <div><small>DAILY ENERGY</small><b>{metrics.tdee.toLocaleString()} <span>kcal</span></b></div>
      <div><small>WATER TARGET</small><b>{(metrics.waterMl / 1000).toFixed(1)} <span>L</span></b></div>
    </div>
  );
}
