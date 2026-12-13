'use client';

import { useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { SettingsHead } from '@/components/settings';
import { Mascot } from '@/components/brand';
import { Segmented, Toggle, useToast } from '@/components/ui';
import { updateProfile } from '@/lib/data';
import { ACCENTS, applyAppearance, THEMES, type Motion } from '@/lib/theme';
import type { Accent, Theme } from '@/lib/types';

export default function AppearancePage() {
  const { data, reload } = useFinance();
  const p = data.profile;
  const toast = useToast();
  const [theme, setTheme] = useState<Theme>(p.theme);
  const [accent, setAccent] = useState<Accent>(p.accent);
  const [motion, setMotion] = useState<Motion>(p.motion);
  const [mascot, setMascot] = useState(p.mascot_enabled);
  const [busy, setBusy] = useState(false);

  async function save(patch: Partial<{ theme: Theme; accent: Accent; motion: Motion; mascot_enabled: boolean }>) {
    const next = { theme, accent, motion, ...patch };
    applyAppearance({ theme: next.theme, accent: next.accent, motion: next.motion });
    setBusy(true);
    try {
      await updateProfile(patch);
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-page">
      <SettingsHead title="Appearance" subtitle="Changes apply straight away and follow you to your other devices." />
      <div className="card stack">
        <div className="field">
          <span className="field-label">Theme</span>
          <Segmented
            wrap
            label="Theme"
            value={theme}
            onChange={(t) => {
              setTheme(t);
              void save({ theme: t });
            }}
            options={THEMES}
          />
        </div>
        <div className="field">
          <span className="field-label">Accent colour</span>
          <div className="choices" role="radiogroup" aria-label="Accent colour">
            {ACCENTS.map((a) => (
              <button
                key={a.value}
                type="button"
                className="choice"
                role="radio"
                aria-checked={accent === a.value}
                disabled={busy}
                onClick={() => {
                  setAccent(a.value);
                  void save({ accent: a.value });
                }}
              >
                <span className="swatch" style={{ background: a.swatch, width: 14, height: 14, borderRadius: 99 }} aria-hidden="true" />
                {a.label}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field-label">Animation</span>
          <Segmented
            wrap
            label="Animation"
            value={motion}
            onChange={(m) => {
              setMotion(m);
              void save({ motion: m });
            }}
            options={[
              { value: 'system', label: 'Match device' },
              { value: 'full', label: 'On' },
              { value: 'reduced', label: 'Reduced' },
            ]}
          />
        </div>
        <div className="row nowrap" style={{ gap: 16, alignItems: 'center' }}>
          <Mascot size={64} mood={mascot ? 'wave' : 'calm'} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <Toggle
              checked={mascot}
              onChange={(v) => {
                setMascot(v);
                void save({ mascot_enabled: v });
              }}
              label="Show Hazel the squirrel"
              hint="Hazel pops up with tips and celebrations. Turn off for a calmer look."
            />
          </div>
        </div>
      </div>
    </div>
  );
}
