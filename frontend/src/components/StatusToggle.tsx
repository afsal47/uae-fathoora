import { useId, useState } from 'react';

export default function StatusToggle({
  name = 'status',
  defaultActive = false,
  active,
  onActiveChange,
  activeLabel = 'Active',
  inactiveLabel = 'Inactive',
}: {
  name?: string;
  defaultActive?: boolean;
  /** Controlled mode — preferred in edit forms so status is not lost on save. */
  active?: boolean;
  onActiveChange?: (active: boolean) => void;
  activeLabel?: string;
  inactiveLabel?: string;
}) {
  const id = useId();
  const [uncontrolled, setUncontrolled] = useState(defaultActive);
  const isControlled = active !== undefined;
  const on = isControlled ? active : uncontrolled;

  const setOn = (next: boolean) => {
    if (!isControlled) setUncontrolled(next);
    onActiveChange?.(next);
  };

  return (
    <div className="status-toggle-wrap">
      <input type="hidden" name={name} value={on ? 'ACTIVE' : 'INACTIVE'} readOnly />
      <button
        type="button"
        id={id}
        role="switch"
        aria-checked={on}
        className={`status-toggle${on ? ' is-on' : ''}`}
        onClick={() => setOn(!on)}
      >
        <span className="status-toggle-track" aria-hidden="true">
          <span className="status-toggle-thumb" />
        </span>
        <span className="status-toggle-label">{on ? activeLabel : inactiveLabel}</span>
      </button>
    </div>
  );
}
