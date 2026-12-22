import { useState } from 'react';
import {
  getCompanionPreferences,
  saveCompanionPreferences,
  type CompanionApp,
  type CompanionPreferences,
} from '@/services/readingCompanion';

export default function ReadingCompanionSettings() {
  const [prefs, setPrefs] = useState(getCompanionPreferences);
  const update = (next: CompanionPreferences) => {
    saveCompanionPreferences(next);
    setPrefs(next);
  };

  return (
    <section className='w-full px-4' aria-label='Reading companion'>
      <h3 className='mb-2 font-semibold'>Reading companion</h3>
      <div className='card border-base-200 bg-base-100 gap-3 border p-4'>
        <label className='flex items-center justify-between gap-2'>
          <span>Companion app</span>
          <select
            className='select select-bordered select-sm w-auto'
            value={prefs.app}
            onChange={(e) => update({ ...prefs, app: e.target.value as CompanionApp })}
          >
            <option value='chatgpt'>ChatGPT</option>
            <option value='gemini'>Gemini</option>
          </select>
        </label>
        <label className='flex cursor-pointer items-center justify-between gap-2'>
          <span>Open automatically when reading</span>
          <input
            className='toggle shrink-0'
            type='checkbox'
            checked={prefs.autoOpen}
            onChange={(e) => update({ ...prefs, autoOpen: e.target.checked })}
          />
        </label>
        <p className='text-base-content/70 text-sm'>
          Drag Android’s split-screen divider to resize the apps. On Galaxy devices, use
          the system window controls to switch to pop-up view. Start voice or screen sharing
          inside ChatGPT itself.
        </p>
      </div>
    </section>
  );
}
