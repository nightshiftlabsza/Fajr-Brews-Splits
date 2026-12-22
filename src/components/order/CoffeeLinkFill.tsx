import { useEffect, useRef, useState } from 'react';
import { describeFilled, fillFromCoffeeInfo, type CoffeeDetailsForm } from '../../lib/coffeeFill';
import { fetchCoffeeInfo } from '../../lib/coffeeInfoClient';
import type { CoffeeInfo } from '../../lib/coffeeInfoParser';
import { StatusBanner } from '../ui/StatusBanner';

interface Props<T extends CoffeeDetailsForm & { name: string }> {
  form: T;
  onChange: (form: T) => void;
  /** Picks the roaster for the order when the link shows which one it is. Returns true when it did. */
  onFoundCoffee?: (info: CoffeeInfo) => Promise<boolean>;
  onFilledDetails?: () => void;
}

export function CoffeeLinkFill<T extends CoffeeDetailsForm & { name: string }>({
  form,
  onChange,
  onFoundCoffee,
  onFilledDetails,
}: Props<T>) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [otherName, setOtherName] = useState<{ name: string; link: string } | null>(null);
  // The person may keep typing while the page loads, so fill into whatever the form holds by then.
  const latest = useRef(form);
  latest.current = form;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function fill() {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    setOtherName(null);
    try {
      const info = await fetchCoffeeInfo(link);
      if (!mounted.current) return;
      const result = fillFromCoffeeInfo(latest.current, info);
      onChange(result.form);
      if (result.filled.some((label) => label !== 'name')) onFilledDetails?.();
      const filled = [...result.filled];
      if (await onFoundCoffee?.(info)) filled.push('roaster');
      if (!mounted.current) return;
      setMessage(describeFilled(filled));
      if (result.otherName) setOtherName({ name: result.otherName, link: info.sourceUrl });
    } catch (caught) {
      if (mounted.current) setError(caught instanceof Error ? caught.message : "Couldn't read that page. You can type the details in yourself.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function replaceName() {
    if (!otherName) return;
    onChange({ ...latest.current, name: otherName.name, productUrl: otherName.link });
    setOtherName(null);
    setMessage('Name replaced.');
  }

  return (
    <div className="field coffee-link-fill">
      <label className="field-label" htmlFor="coffee-link-input">Paste a link to the coffee</label>
      <div className="coffee-link-row">
        <input
          id="coffee-link-input"
          className="input"
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={link}
          onChange={(event) => setLink(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void fill();
            }
          }}
          placeholder="https://"
          aria-describedby="coffee-link-hint"
        />
        <button type="button" className="btn btn-secondary" onClick={() => void fill()} disabled={busy || !link.trim()}>
          {busy ? 'Reading…' : 'Fill in'}
        </button>
      </div>
      <span id="coffee-link-hint" className="field-hint">Optional. We fill in what we can find, and you can change anything.</span>
      {error && <StatusBanner urgent className="alert alert-error">{error}</StatusBanner>}
      {message && <StatusBanner className="coffee-link-message">{message}</StatusBanner>}
      {otherName && (
        <div className="coffee-link-message">
          <span>The link calls this coffee "{otherName.name}".</span>{' '}
          <button type="button" className="btn btn-ghost" onClick={replaceName}>Replace name</button>
        </div>
      )}
    </div>
  );
}
