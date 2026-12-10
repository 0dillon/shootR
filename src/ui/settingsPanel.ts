// Live settings panel generated from CONFIG_SCHEMA. Changes apply immediately
// and persist to localStorage.

import { CONFIG_SCHEMA, DEFAULT_CONFIG, type ConfigKey, type ConfigStore } from '../config';

export interface SettingsActions {
  onLoadRecording(file: File): void;
  onTestPhoto?(file: File): void;
  onRecord(): void;
  onConfidenceChanged(): void;
}

export class SettingsPanel {
  readonly root: HTMLDivElement;
  private inputs = new Map<ConfigKey, { el: HTMLInputElement | HTMLSelectElement; out?: HTMLOutputElement }>();
  visible = false;

  constructor(parent: HTMLElement, private store: ConfigStore, actions: SettingsActions) {
    const root = document.createElement('div');
    root.id = 'settings';
    root.hidden = true;
    this.root = root;

    const head = document.createElement('div');
    head.className = 'settings-head';
    head.innerHTML = '<strong>Settings</strong><span class="dim">changes apply live · saved automatically</span>';
    const close = button('Close', () => this.toggle(false));
    head.appendChild(close);
    root.appendChild(head);

    const groups = new Map<string, HTMLFieldSetElement>();
    for (const f of CONFIG_SCHEMA) {
      let fs = groups.get(f.group);
      if (!fs) {
        fs = document.createElement('fieldset');
        const lg = document.createElement('legend');
        lg.textContent = f.group;
        fs.appendChild(lg);
        groups.set(f.group, fs);
        root.appendChild(fs);
      }
      const row = document.createElement('label');
      row.className = 'setting';
      row.title = f.help;
      const name = document.createElement('span');
      name.textContent = f.label;
      row.appendChild(name);
      const cur = store.value[f.key];
      if (f.kind === 'range') {
        const el = document.createElement('input');
        el.type = 'range';
        el.min = String(f.min);
        el.max = String(f.max);
        el.step = String(f.step);
        el.value = String(cur);
        const out = document.createElement('output');
        el.addEventListener('input', () => {
          store.set({ [f.key]: Number(el.value) } as Partial<typeof store.value>);
          if (f.key.startsWith('min') && f.key.endsWith('Confidence')) actions.onConfidenceChanged();
        });
        row.append(el, out);
        this.inputs.set(f.key, { el, out });
      } else if (f.kind === 'bool') {
        const el = document.createElement('input');
        el.type = 'checkbox';
        el.checked = Boolean(cur);
        el.addEventListener('change', () => store.set({ [f.key]: el.checked } as Partial<typeof store.value>));
        row.appendChild(el);
        this.inputs.set(f.key, { el });
      } else if (f.kind === 'select') {
        const el = document.createElement('select');
        for (const o of f.options) el.add(new Option(o, o));
        el.value = String(cur);
        el.addEventListener('change', () => store.set({ [f.key]: el.value } as Partial<typeof store.value>));
        row.appendChild(el);
        this.inputs.set(f.key, { el });
      } else {
        const el = document.createElement('input');
        el.type = f.secret ? 'password' : 'text';
        el.value = String(cur);
        el.autocomplete = 'off';
        el.addEventListener('change', () => store.set({ [f.key]: el.value } as Partial<typeof store.value>));
        row.appendChild(el);
        this.inputs.set(f.key, { el });
      }
      const help = document.createElement('small');
      help.textContent = f.help;
      fs.append(row, help);
    }

    const tools = document.createElement('fieldset');
    tools.innerHTML = '<legend>Tools</legend>';
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = 'application/json,.json';
    file.hidden = true;
    file.addEventListener('change', () => {
      if (file.files?.[0]) actions.onLoadRecording(file.files[0]);
      file.value = '';
    });
    const photo = document.createElement('input');
    photo.type = 'file';
    photo.accept = 'image/*';
    photo.hidden = true;
    photo.addEventListener('change', () => {
      if (photo.files?.[0]) actions.onTestPhoto?.(photo.files[0]);
      photo.value = '';
    });
    tools.append(
      button('Save last seconds of hand data (R)', () => actions.onRecord()),
      button('Replay a recording…', () => file.click()),
      button('Test hand photo…', () => photo.click()),
      button('Reset all to defaults', () => {
        store.reset();
        actions.onConfidenceChanged();
      }),
      file,
      photo,
    );
    root.appendChild(tools);
    parent.appendChild(root);
    store.onChange(() => this.sync());
    this.sync();
  }

  toggle(force?: boolean): void {
    this.visible = force ?? !this.visible;
    this.root.hidden = !this.visible;
    if (this.visible) this.sync();
  }

  private sync(): void {
    for (const [k, { el, out }] of this.inputs) {
      const v = this.store.value[k];
      if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = Boolean(v);
      else if (document.activeElement !== el) el.value = String(v);
      if (out) {
        const def = DEFAULT_CONFIG[k];
        out.textContent = `${v}${v === def ? '' : ' *'}`;
      }
    }
  }
}

export function button(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener('click', onClick);
  return b;
}
