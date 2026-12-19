import { useEffect, useState } from 'react';

export function announce(message: string) {
  document.dispatchEvent(new CustomEvent('fb-announce', { detail: message }));
}

export function LiveAnnouncer() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    let timer: number;
    function receive(event: Event) {
      setMessage('');
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setMessage((event as CustomEvent<string>).detail), 50);
    }
    document.addEventListener('fb-announce', receive);
    return () => {
      document.removeEventListener('fb-announce', receive);
      window.clearTimeout(timer);
    };
  }, []);
  return <div role="status" aria-atomic="true" className="sr-only">{message}</div>;
}
