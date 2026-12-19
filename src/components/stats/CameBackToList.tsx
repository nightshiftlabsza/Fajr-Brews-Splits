import { useState } from 'react';
import type { CameBackToRoaster } from '../../lib/yearInCoffee';

export function CameBackToList({ roasters, totalGrams }: { roasters: CameBackToRoaster[]; totalGrams?: number }) {
  const [expanded, setExpanded] = useState(false);
  if (!roasters.length) return null;
  const total = totalGrams ?? roasters.reduce((sum, r) => sum + r.grams, 0);
  return (
    <>
      <ol className="journal-roasters">
        {(expanded ? roasters : roasters.slice(0, 4)).map(r => (
          <li key={r.id ?? r.name}>
            <span>{r.name}</span>
            <span>{r.grams} g</span>
            <span className="journal-track" aria-hidden="true">
              <span style={{ width: (100 * r.grams / Math.max(total, 1)) + '%' }} />
            </span>
          </li>
        ))}
      </ol>
      {roasters.length > 4 && (
        <button className="btn btn-ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show fewer roasters' : 'Show all ' + roasters.length + ' roasters'}
        </button>
      )}
    </>
  );
}
