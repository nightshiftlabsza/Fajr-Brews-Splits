import { lazy, Suspense, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/appStore';
import {
  getCountedOrders,
  yearsFromEntries,
  getLocalTodayString,
  resolveLinkedStatsPerson,
  summarisePeriod,
  type StatsDateRange,
} from '../../lib/myStats';
import { formatDateShort, formatZAR } from '../../lib/formatters';
import { YearPicker } from '../stats/YearPicker';
import { MonthlyChart } from '../stats/MonthlyChart';
import { CameBackToList } from '../stats/CameBackToList';
import '../../styles/stats.css';
import '../../styles/stats-phone.css';
const YearInCoffee = lazy(() => import('../stats/YearInCoffee').then(m => ({ default: m.YearInCoffee })));

export function MyStatsPage() {
  const { orders, roasters, people, linkedPersonId, linkResolution, isLoading } = useAppStore(
    useShallow((s) => ({
      orders: s.orders,
      roasters: s.roasters,
      people: s.people,
      linkedPersonId: s.linkedPersonId,
      linkResolution: s.linkResolution,
      isLoading: s.isLoading,
    })),
  );

  const [showAll, setShowAll] = useState(false);
  const [range, setRange] = useState<StatsDateRange>({ preset: 'all' });
  const [selectedYear, setSelectedYear] = useState<string | null>(null);
  const [currentView, setCurrentView] = useState<'overview' | 'year-in-coffee'>('overview');

  const today = useMemo(() => getLocalTodayString(), []);
  const currentCalendarYear = today.split('-')[0] ?? '';

  const personNames = useMemo(
    () => Object.fromEntries(people.map((person) => [person.id, person.name])),
    [people],
  );

  const linkedStatsPerson = resolveLinkedStatsPerson(linkedPersonId, linkResolution);

  const { entries: allCountedOrders, skippedCount } = useMemo(
    () => getCountedOrders(orders, linkedStatsPerson.personId, personNames, roasters),
    [orders, linkedStatsPerson.personId, personNames, roasters],
  );

  const availableYears = useMemo(
    () => yearsFromEntries(allCountedOrders),
    [allCountedOrders],
  );

  const orderCountByYear = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const entry of allCountedOrders) {
      const y = entry.order.orderDate.split('-')[0] ?? '';
      counts[y] = (counts[y] ?? 0) + 1;
    }
    return counts;
  }, [allCountedOrders]);

  const summary = useMemo(() => {
    return summarisePeriod(allCountedOrders, {
      year: selectedYear ?? undefined,
      range: selectedYear ? undefined : range,
      today,
      allTimeOrders: allCountedOrders,
      skippedCount,
    });
  }, [allCountedOrders, selectedYear, range, today, skippedCount]);

  if (isLoading) return <p className="page-container" role="status">Loading your coffee history…</p>;

  if (linkedStatsPerson.state !== 'ready' || !allCountedOrders.length) {
    return (
      <div className="page-container journal">
        <h1>Your coffee</h1>
        <section className="journal-message">
          {linkedStatsPerson.state === 'unlinked' ? (
            <>
              <h2>Link a profile to view your stats</h2>
              <p>Ask the organiser to add your sign-in email to your entry in the people directory.</p>
            </>
          ) : linkedStatsPerson.state === 'ambiguous' ? (
            <>
              <h2>We still need to confirm your profile</h2>
              <p>Confirm which directory entry is yours to see your coffee history.</p>
            </>
          ) : (
            <>
              <h2>No orders you were part of yet</h2>
              <p>{skippedCount ? 'Some orders could not be counted. Check the splits in Past Orders.'
                : 'Your coffee history starts when an order with your coffee is complete.'}</p>
              <a href="/" className="btn btn-primary">Start an order →</a>
            </>
          )}
        </section>
      </div>
    );
  }

  if (currentView === 'year-in-coffee') {
    return (
      <Suspense fallback={<p role="status">Loading recap…</p>}><YearInCoffee
        counted={{ entries: allCountedOrders, skippedCount }}
        orders={orders}
        personId={linkedStatsPerson.personId}
        personNames={personNames}
        roasters={roasters}
        initialYear={selectedYear ?? availableYears[0]}
        onBack={() => setCurrentView('overview')}
      /></Suspense>
    );
  }

  const recapYear = selectedYear ?? availableYears[0];
  const favourite = summary.favouriteRoaster;
  const spansYears = yearsFromEntries(summary.entries).length > 1;
  return (
    <div className="page-container journal">
      <header className="journal-heading">
        <h1>Your coffee</h1>
        <div className="journal-controls">
          <YearPicker
            years={availableYears}
            selectedRange={selectedYear ? { preset: 'all' } : range}
            selectedYear={selectedYear}
            currentYear={currentCalendarYear}
            orderCountByYear={orderCountByYear}
            totalOrdersCount={allCountedOrders.length}
            onSelectYear={(yr) => {
              setShowAll(false);
              setSelectedYear(yr);
              if (yr) setRange({ preset: 'all' });
            }}
            onSelectRange={(r) => {
              setShowAll(false);
              setSelectedYear(null);
              setRange(r);
            }}
          />
          <button className="stats-recap-banner" onClick={() => setCurrentView('year-in-coffee')}>
            Your Year in Coffee, {recapYear}{recapYear === currentCalendarYear ? ' so far' : ''} →
            <span className="sr-only">A look back at your year</span>
          </button>
        </div>
      </header>
      {skippedCount > 0 && <p role="status">{skippedCount} {skippedCount === 1 ? 'order' : 'orders'} in your history could not be counted.</p>}
      {summary.rangeStatus === 'incomplete' || summary.rangeStatus === 'invalid' || !summary.ordersCount ? (
        <section className="journal-message" role="status">
          <h2>{summary.rangeStatus === 'incomplete' ? 'Choose both a start and an end date'
            : summary.rangeStatus === 'invalid' ? 'Start date cannot be after end date' : 'No orders in this range yet'}</h2>
          <button className="btn btn-secondary" onClick={() => { setSelectedYear(null); setRange({ preset: 'all' }); }}>
            Show all time
          </button>
        </section>
      ) : (
        <>
          {range.preset === 'custom' && range.startDate && range.endDate && (
            <p className="journal-dates">{formatDateShort(range.startDate)} – {formatDateShort(range.endDate)}</p>
          )}
          <dl className="journal-totals" aria-label="Key coffee facts">
            <div><dt>Your share incl. fees</dt><dd>{formatZAR(summary.totalShareZar)}</dd></div>
            <div><dt>Coffee taken</dt><dd>{summary.kgTaken} kg</dd></div>
            <div><dt>Avg. per 250 g</dt><dd>{summary.costPer250g === null ? '—' : formatZAR(summary.costPer250g)}</dd></div>
            <div><dt>Bags you shared in</dt><dd>{summary.bagsSharedIn}</dd></div>
          </dl>
          <div className="journal-body">
            <section>
              <div className="journal-title">
                <h2>Order history</h2>
                <span>{summary.ordersCount} completed {summary.ordersCount === 1 ? 'order' : 'orders'}</span>
              </div>
              <p className="sr-only">From orders you were part of, once they are done.</p>
              <ul className={showAll ? 'journal-orders expanded' : 'journal-orders'}>
                {(showAll ? summary.entries : summary.entries.slice(0, 6)).map(({ order, roaster, personCalc, lotNames }) => (
                  <li key={order.id}>
                    <div>
                      <strong>{lotNames.join(', ') || order.name}</strong>
                      <small>{[formatDateShort(order.orderDate), roaster?.name, lotNames.length && order.name].filter(Boolean).join(' · ')}</small>
                    </div>
                    <div>
                      <strong><span className="sr-only">Your share: </span>{formatZAR(personCalc.totalFinal)}</strong>
                      <small>{personCalc.totalGrams} g</small>
                    </div>
                  </li>
                ))}
              </ul>
              {summary.ordersCount > 3 && (
                <button className={summary.ordersCount > 6 ? 'btn btn-ghost' : 'btn btn-ghost journal-mobile'} aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
                  {showAll ? 'Show fewer orders' : 'Show all ' + summary.ordersCount + ' orders'}
                </button>
              )}
            </section>
            <div className="journal-patterns">
              <section>
                <div className="journal-title">
                  <h2>Roasters tried</h2><span>{summary.roastersTried}</span>
                </div>
                <CameBackToList roasters={summary.roastersByWeight} totalGrams={summary.gramsTaken} />
                {favourite && <p>{favourite.name} · {Math.round(favourite.share * 100)}% of the coffee you took · {favourite.orderCount} {favourite.orderCount === 1 ? 'order' : 'orders'}</p>}
                {summary.unassignedRoasterOrderCount > 0 && (
                  <p>{summary.unassignedRoasterOrderCount} {summary.unassignedRoasterOrderCount === 1 ? 'order has' : 'orders have'} no roaster saved</p>
                )}
              </section>
              {summary.ordersCount > 1 && (
                <section>
                  <MonthlyChart monthlyOrders={summary.monthlyOrders} busiestMonth={summary.busiestMonth} />
                  {spansYears && <p>Counts combine the same month across years.</p>}
                </section>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
