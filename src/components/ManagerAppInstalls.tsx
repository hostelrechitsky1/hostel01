import { useEffect, useMemo, useState } from 'react';
import { BellRing, Check, RefreshCw, Search, ShieldCheck, Smartphone } from 'lucide-react';
import type { Student } from '../types';
import './ManagerAppInstalls.css';

type InstallPlatform = 'ios' | 'android' | 'desktop';

type AppInstallRecord = {
  studentId: string;
  platform: InstallPlatform;
  installedAt: number;
  pushEnabled: boolean;
};

const PLATFORM_LABELS: Record<InstallPlatform, string> = {
  ios: 'iPhone / iPad',
  android: 'Android',
  desktop: 'Desktop',
};

const formatInstallDate = (timestamp: number) => {
  if (!timestamp) return '';
  try {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'Europe/Minsk' }).format(timestamp);
  } catch {
    return '';
  }
};

export default function ManagerAppInstalls({
  students,
  getManagerIdentity,
  verified = true,
  onVerify,
  verifyPending = false,
}: {
  students: Student[];
  getManagerIdentity: () => Promise<{ email: string; token: string } | null>;
  verified?: boolean;
  onVerify?: () => void;
  verifyPending?: boolean;
}) {
  const [installs, setInstalls] = useState<AppInstallRecord[]>([]);
  const [loading, setLoading] = useState(verified);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!verified) {
      setLoading(false);
      setError('');
      return;
    }
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const identity = await getManagerIdentity();
        if (!identity) throw new Error('Verify with Google to see app downloads.');
        const response = await fetch('/.netlify/functions/manager-app-installs', {
          headers: { Authorization: `Bearer ${identity.token}`, 'X-Manager-Email': identity.email },
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok || !Array.isArray(result.installs)) {
          throw new Error(response.status === 401 || response.status === 403
            ? 'Verify with an authorized Google account to see app downloads.'
            : 'Could not load app downloads. Please try again.');
        }
        if (!controller.signal.aborted) setInstalls(result.installs);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error && /Verify with/.test(cause.message)
            ? cause.message
            : 'Could not load app downloads. Please try again.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    void load();
    return () => controller.abort();
  }, [getManagerIdentity, refreshKey, verified]);

  const studentsById = useMemo(() => new Map(students.map((student) => [student.id, student])), [students]);

  const visible = useMemo(() => installs
    .map((install) => ({ ...install, student: studentsById.get(install.studentId) }))
    .filter((install): install is AppInstallRecord & { student: Student } => Boolean(install.student))
    .filter(({ student, platform }) => {
      const query = search.trim().toLowerCase();
      if (!query) return true;
      const platformLabel = (PLATFORM_LABELS[platform] ?? platform).toLowerCase();
      return (
        student.name.toLowerCase().includes(query)
        || student.roomNumber.toLowerCase().includes(query)
        || platformLabel.includes(query)
      );
    })
    .sort((a, b) => a.student.roomNumber.localeCompare(b.student.roomNumber, undefined, { numeric: true })),
  [installs, search, studentsById]);

  const matchedInstalls = useMemo(
    () => installs.filter((install) => studentsById.has(install.studentId)),
    [installs, studentsById],
  );
  const matchedCount = matchedInstalls.length;
  const pushEnabledCount = useMemo(
    () => matchedInstalls.filter((install) => install.pushEnabled).length,
    [matchedInstalls],
  );

  if (!verified) {
    return (
      <section className="manager-installs" aria-labelledby="manager-installs-title">
        <div className="manager-installs-heading">
          <div className="manager-installs-icon" aria-hidden="true">
            <Smartphone size={22} />
          </div>
          <div className="manager-installs-heading-text">
            <h3 id="manager-installs-title">App downloads</h3>
            <p>Verify with Google to see residents who installed HostelOne.</p>
          </div>
          {onVerify && (
            <button
              type="button"
              className="manager-installs-verify-btn"
              onClick={onVerify}
              disabled={verifyPending}
            >
              <ShieldCheck size={16} aria-hidden="true" />
              {verifyPending ? 'Verifying…' : 'Verify with Google'}
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="manager-installs" aria-labelledby="manager-installs-title">
      <div className="manager-installs-heading">
        <div className="manager-installs-icon" aria-hidden="true">
          <Smartphone size={22} />
        </div>
        <div className="manager-installs-heading-text">
          <h3 id="manager-installs-title">App downloads</h3>
          <p>Residents who installed HostelOne and opened it or signed in.</p>
        </div>
        <div className="manager-installs-badges">
          <span className="manager-installs-count">
            {loading ? 'Checking…' : error ? 'Unavailable' : `${matchedCount} downloaded`}
          </span>
          {!loading && !error && pushEnabledCount > 0 && (
            <span className="manager-installs-count manager-installs-count--push">
              {pushEnabledCount} push on
            </span>
          )}
        </div>
      </div>

      <div className="manager-installs-toolbar">
        <label className="manager-installs-search">
          <Search size={17} aria-hidden="true" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search app downloads"
            placeholder="Search name, room, or device"
          />
        </label>
        <button type="button" onClick={() => setRefreshKey((value) => value + 1)} disabled={loading}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh
        </button>
      </div>

      {error && <p className="manager-installs-message manager-installs-error" role="alert">{error}</p>}
      {error ? null : loading && installs.length === 0 ? (
        <p className="manager-installs-message" role="status">Checking app downloads…</p>
      ) : visible.length === 0 ? (
        <p className="manager-installs-message">
          {search ? 'No matching residents found.' : 'No residents have added HostelOne to their Home Screen yet.'}
        </p>
      ) : (
        <div className="manager-installs-list">
          {visible.map(({ studentId, student, platform, installedAt, pushEnabled }) => {
            const deviceLabel = PLATFORM_LABELS[platform] ?? 'Desktop';
            const dateLabel = formatInstallDate(installedAt);
            return (
              <div className="manager-installs-row" key={studentId}>
                <span className="manager-installs-avatar" aria-hidden="true">
                  {student.name.trim().charAt(0).toUpperCase()}
                </span>
                <div className="manager-installs-person">
                  <strong>{student.name}</strong>
                  <span>Room {student.roomNumber}</span>
                </div>
                <div className="manager-installs-device">
                  <span>{deviceLabel}</span>
                  {dateLabel && <small>{dateLabel}</small>}
                </div>
                <span className={pushEnabled ? 'manager-installs-status manager-installs-status--push' : 'manager-installs-status'}>
                  {pushEnabled ? <BellRing size={13} aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}
                  {pushEnabled ? 'Push on' : 'Installed'}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
