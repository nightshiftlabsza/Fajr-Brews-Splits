import { useEffect, useMemo, useState } from 'react';
import type { CoffeeLot, Order } from '../../types';
import { useAppStore } from '../../store/appStore';
import { Sheet } from '../ui/Sheet';
import { StatusBanner } from '../ui/StatusBanner';
import { renderStickerPng } from '../../lib/stickerRender';
import type { StickerDetails, StickerSize } from '../../lib/stickerLayout';
import {
  DEFAULT_DOSE_GRAMS,
  canSaveStickerDetails,
  canSharePicture,
  dosesPerBag,
  localIsoDate,
  notesToText,
  readStickerSize,
  savePicture,
  sharePicture,
  stickerFileName,
  textToNotes,
  writeStickerSize,
} from '../../lib/stickerSheet';

interface Props {
  order: Order;
  lot: CoffeeLot;
  onClose: () => void;
}

const SIZES: { value: StickerSize; label: string }[] = [
  { value: '40x30', label: '40 x 30 mm' },
  { value: '50x30', label: '50 x 30 mm' },
];

function blankToUndefined(text: string): string | undefined {
  const trimmed = text.trim();
  return trimmed || undefined;
}

export function StickerSheet({ order, lot, onClose }: Props) {
  const roasters = useAppStore((s) => s.roasters);
  const saveCoffeeStickerDetails = useAppStore((s) => s.saveCoffeeStickerDetails);

  const lotIndex = order.lots.findIndex((candidate) => candidate.id === lot.id);
  const lastDate = useMemo(
    () => order.lots.slice(0, Math.max(lotIndex, 0)).reverse().find((candidate) => candidate.roastDate)?.roastDate,
    [order.lots, lotIndex],
  );
  const roaster = roasters.find((candidate) => candidate.id === order.roasterId);
  const roasterName = order.roasterSnapshot?.name || roaster?.name || '';
  const roasterLogoUrl = order.roasterSnapshot?.logoUrl || roaster?.logoUrl;
  const savable = canSaveStickerDetails(order);

  const [roastDate, setRoastDate] = useState(lot.roastDate ?? localIsoDate());
  const [dose, setDose] = useState(String(DEFAULT_DOSE_GRAMS));
  const [size, setSize] = useState<StickerSize>(readStickerSize);
  const [country, setCountry] = useState(lot.country ?? '');
  const [variety, setVariety] = useState(lot.variety ?? '');
  const [process, setProcess] = useState(lot.process ?? '');
  const [notes, setNotes] = useState(notesToText(lot.tastingNotes));
  const [dateChosen, setDateChosen] = useState(false);
  const [picture, setPicture] = useState<{ file: File; url: string; details: StickerDetails; size: StickerSize } | null>(null);
  const [drawError, setDrawError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [closeAnyway, setCloseAnyway] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const doseGrams = Number(dose);
  const doses = dosesPerBag(lot.gramsPerBag, doseGrams);
  const details: StickerDetails = useMemo(() => ({
    roasterName,
    roasterLogoUrl,
    coffeeName: lot.name,
    country: blankToUndefined(country),
    variety: blankToUndefined(variety),
    process: blankToUndefined(process),
    tastingNotes: textToNotes(notes),
    roastDate: roastDate || undefined,
    doseGrams: Number.isFinite(doseGrams) && doseGrams > 0 ? doseGrams : undefined,
  }), [roasterName, roasterLogoUrl, lot.name, country, variety, process, notes, roastDate, doseGrams]);

  useEffect(() => {
    let current = true;
    let url: string | null = null;
    const timer = window.setTimeout(() => {
      renderStickerPng(details, size).then(
        (blob) => {
          if (!current) return;
          url = URL.createObjectURL(blob);
          setPicture({ file: new File([blob], stickerFileName(lot.name), { type: 'image/png' }), url, details, size });
          setDrawError(null);
        },
        () => {
          if (current) setDrawError('Could not draw the sticker. Close this and open it again.');
        },
      );
    }, 150);
    return () => {
      current = false;
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [details, size, lot.name]);

  const detailsChanged =
    blankToUndefined(country) !== lot.country ||
    blankToUndefined(variety) !== lot.variety ||
    blankToUndefined(process) !== lot.process ||
    notes !== notesToText(lot.tastingNotes);
  const dateChanged = roastDate !== (lot.roastDate ?? '');

  // After an edit the old picture stays on screen until the new one is drawn, but it must not be sent.
  const ready = picture?.details === details && picture.size === size;
  const sharing = picture ? canSharePicture(picture.file) : false;

  function chooseSize(next: StickerSize) {
    setSize(next);
    writeStickerSize(next);
  }

  function chooseDate(next: string) {
    setRoastDate(next);
    setDateChosen(true);
  }

  function saveDetails(date: string | undefined): Promise<void> {
    return saveCoffeeStickerDetails(order.id, lot.id, {
      roastDate: date || undefined,
      country: blankToUndefined(country),
      variety: blankToUndefined(variety),
      process: blankToUndefined(process),
      tastingNotes: textToNotes(notes),
    });
  }

  // Closing keeps what was typed. A date the person never touched is only today's suggestion, so it is not saved.
  async function close() {
    if (busy || closeAnyway || !savable || !(detailsChanged || (dateChosen && dateChanged))) {
      onClose();
      return;
    }
    setBusy(true);
    setMessage({ tone: 'success', text: 'Saving…' });
    try {
      await saveDetails(dateChosen ? roastDate : lot.roastDate);
      onClose();
    } catch {
      setCloseAnyway(true);
      setBusy(false);
      setMessage({ tone: 'error', text: 'We could not save these details to the coffee. Close again to leave without saving.' });
    }
  }

  // The save starts first and is not awaited before sharing, because phones only allow
  // the share sheet right after a tap.
  async function send(action: 'share' | 'save') {
    if (!picture || !ready || busy) return;
    setBusy(true);
    setMessage(null);
    const saving = savable && (detailsChanged || dateChanged)
      ? saveDetails(roastDate).then(() => null, () => 'We could not save these details to the coffee. The picture is still ready to use.')
      : Promise.resolve(null);

    let text: string | null = null;
    if (action === 'share' && sharing) {
      const outcome = await sharePicture(picture.file);
      if (outcome === 'fell-back') text = 'Sharing did not work, so the picture was saved to this device instead.';
    } else {
      savePicture(picture.file);
      text = action === 'share' ? 'This device cannot share straight to an app, so the picture was saved instead. Open the Niimbot app and add it from there.' : 'Picture saved.';
    }
    const saveError = await saving;
    setBusy(false);
    if (saveError) setMessage({ tone: 'error', text: saveError });
    else if (text) setMessage({ tone: 'success', text });
  }

  return (
    <Sheet
      isOpen={true}
      onClose={() => void close()}
      title="Sticker"
      description={lot.name}
      fullHeight
      className="sticker-sheet"
      footer={
        <>
          {message && <StatusBanner urgent={message.tone === 'error'} className={`alert ${message.tone === 'success' ? 'alert-success' : 'alert-error'}`}>{message.text}</StatusBanner>}
          <button type="button" className="btn btn-secondary" disabled={!ready || busy} onClick={() => void send('save')}>
            Save picture
          </button>
          <button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={() => void send('share')}>
            Share to Niimbot app
          </button>
        </>
      }
    >
      <div className="sticker-preview">
        {picture ? (
          <img src={picture.url} alt={`Preview of the sticker for ${lot.name}`} className="sticker-preview-image" />
        ) : (
          <div className="sticker-preview-empty">Drawing the sticker…</div>
        )}
      </div>
      {drawError && <StatusBanner urgent className="alert alert-error">{drawError}</StatusBanner>}
      {!savable && <p className="field-hint">Changes here aren't saved.</p>}
      {!sharing && picture && <p className="field-hint">This device cannot share straight to an app, so the picture will be saved instead.</p>}

      <div className="sticker-fields">
        <div className="sticker-field">
          <label htmlFor="sticker-roast-date" className="field-label">Roast date</label>
          <div className="sticker-date-row">
            <input id="sticker-roast-date" type="date" className="input" value={roastDate} onChange={(event) => chooseDate(event.target.value)} />
            <button type="button" className="btn btn-secondary" onClick={() => chooseDate(localIsoDate())}>Today</button>
          </div>
          {lastDate && lastDate !== roastDate && (
            <button type="button" className="btn btn-ghost btn-sm sticker-link" onClick={() => chooseDate(lastDate)}>Same as the last coffee</button>
          )}
        </div>

        <div className="sticker-field">
          <label htmlFor="sticker-dose" className="field-label">Grams per dose</label>
          <input id="sticker-dose" type="number" inputMode="decimal" min="1" className="input" value={dose} onChange={(event) => setDose(event.target.value)} aria-describedby="sticker-dose-hint" />
          <span id="sticker-dose-hint" className="field-hint">
            {doses ? `A ${lot.gramsPerBag} g bag is about ${doses} ${doses === 1 ? 'dose' : 'doses'}. Ask for that many copies in the Niimbot app.` : 'Enter the grams in one dose.'}
          </span>
        </div>

        <fieldset className="sticker-field sticker-size">
          <legend className="field-label">Label size</legend>
          <div className="sticker-size-options">
            {SIZES.map((option) => (
              <label key={option.value} className={`sticker-size-option${size === option.value ? ' is-selected' : ''}`}>
                <input type="radio" name="sticker-size" value={option.value} checked={size === option.value} onChange={() => chooseSize(option.value)} />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="sticker-field">
          <label htmlFor="sticker-country" className="field-label">Country</label>
          <input id="sticker-country" className="input" value={country} onChange={(event) => setCountry(event.target.value)} />
        </div>
        <div className="sticker-field">
          <label htmlFor="sticker-variety" className="field-label">Variety</label>
          <input id="sticker-variety" className="input" value={variety} onChange={(event) => setVariety(event.target.value)} />
        </div>
        <div className="sticker-field">
          <label htmlFor="sticker-process" className="field-label">Process</label>
          <input id="sticker-process" className="input" value={process} onChange={(event) => setProcess(event.target.value)} />
        </div>
        <div className="sticker-field">
          <label htmlFor="sticker-notes" className="field-label">Tasting notes</label>
          <input id="sticker-notes" className="input" value={notes} onChange={(event) => setNotes(event.target.value)} aria-describedby="sticker-notes-hint" />
          <span id="sticker-notes-hint" className="field-hint">Separate notes with commas.</span>
        </div>
      </div>

      <ol className="sticker-steps">
        <li>Tap Share and choose the Niimbot app. If it isn't in the list, save the picture to your photos.</li>
        <li>In the Niimbot app, add the picture to your label.</li>
        <li>Set the number of copies and print.</li>
      </ol>
    </Sheet>
  );
}
