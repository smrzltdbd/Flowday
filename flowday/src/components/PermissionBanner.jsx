import Icon from './icons.jsx';

export default function PermissionBanner({ onOpen, onDismiss }) {
  return (
    <section className="permission-banner glass-soft" aria-label="First-run permission and device setup">
      <span className="permission-banner-icon"><Icon name="bell" size={17} /></span>
      <div className="permission-banner-copy">
        <span className="tiny muted">DEVICE SETUP</span>
        <b>Set up reminders & health access</b>
        <p>Review the alert permissions and health connections available on this device. Flowday’s local saving is already on; shared file access is not required.</p>
        <div className="permission-banner-actions">
          <button type="button" onClick={onOpen}>Review & enable</button>
          <button type="button" className="permission-banner-skip" onClick={onDismiss}>Later</button>
        </div>
      </div>
      <Icon name="chevR" size={16} />
    </section>
  );
}
