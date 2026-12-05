/**
 * The small icon area on the card / Apple Pay buttons ("make a nice little
 * icon area on the Apple Pay card pay buttons"): a card, Apple Pay and Google Pay, as three
 * quiet white chips. Decorative only; the button's own words say what it does.
 */
export default function PayMarks() {
  return (
    <span className="pay-marks" aria-hidden="true">
      <span className="pay-mark pay-mark-card" title="Card">
        <svg viewBox="0 0 24 16" width="20" height="13">
          <rect x="0.75" y="0.75" width="22.5" height="14.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <rect x="0.75" y="4" width="22.5" height="2.6" fill="currentColor" />
          <rect x="3.5" y="10" width="6" height="1.8" rx="0.9" fill="currentColor" />
        </svg>
      </span>
      <span className="pay-mark pay-mark-apple" title="Apple Pay">
        <svg viewBox="0 0 14 17" width="10" height="12">
          <path
            fill="currentColor"
            d="M11.6 9c0-2 1.7-3 1.7-3-1-1.4-2.5-1.6-3-1.6-1.3-.1-2.5.8-3.1.8-.7 0-1.6-.8-2.7-.8C3.1 4.4 1.8 5.2 1 6.5c-1.5 2.6-.4 6.5 1.1 8.6.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7s1.7.7 2.8.7c1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.4S11.6 12 11.6 9zM9.5 3c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.5.6-1 1.6-.9 2.6 1 .1 1.9-.5 2.5-1.2z"
          />
        </svg>
        <span>Pay</span>
      </span>
      <span className="pay-mark pay-mark-google" title="Google Pay">
        <b>G</b>
        <span>Pay</span>
      </span>
    </span>
  );
}
