import flowdayLogo from '../../assets/flowday-logo.png';

export default function BrandLogo({ className = '', wordmark = 'FLOWDAY' }) {
  return (
    <span className={`brand-lockup ${className}`.trim()}>
      <img className="brand-mark" src={flowdayLogo} alt={wordmark ? '' : 'FlowDay logo'} width="34" height="34" decoding="async" />
      {wordmark && <span className="brand-wordmark">{wordmark}</span>}
    </span>
  );
}
