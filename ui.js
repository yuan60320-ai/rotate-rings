// 侧边栏参数面板:由 config.js 的 SCHEMA 自动生成
import { SCHEMA, DEFAULTS } from './config.js';

// onChange(key, value):参数变化回调
export function buildPanel(container, params, onChange, onRegenerate, onReset) {
  container.innerHTML = '';

  const title = document.createElement('h2');
  title.textContent = 'Rotate Rings 参数';
  container.appendChild(title);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const btnRegen = button('重新生成关卡', onRegenerate);
  const btnReset = button('恢复默认', onReset);
  actions.append(btnRegen, btnReset);
  container.appendChild(actions);

  for (const group of SCHEMA) {
    const section = document.createElement('section');
    const h = document.createElement('h3');
    h.textContent = group.group;
    section.appendChild(h);

    for (const item of group.items) {
      const row = document.createElement('label');
      row.className = 'row';
      const name = document.createElement('span');
      name.textContent = item.label;
      row.appendChild(name);

      if (item.type === 'text') {
        const input = document.createElement('input');
        input.type = 'text';
        input.value = params[item.key] ?? '';
        input.addEventListener('input', () => {
          params[item.key] = input.value;
          onChange(item.key, input.value, { level: false });
        });
        row.appendChild(input);
        row.classList.add('text');
      } else if (item.type === 'bool') {
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !!params[item.key];
        input.addEventListener('change', () => {
          params[item.key] = input.checked;
          onChange(item.key, input.checked, { level: false });
        });
        row.appendChild(input);
        row.classList.add('bool');
      } else if (item.type === 'range' || item.type === 'int') {
        const input = document.createElement('input');
        input.type = 'range';
        input.min = item.min;
        input.max = item.max;
        input.step = item.step;
        input.value = params[item.key];
        const out = document.createElement('output');
        out.textContent = fmt(params[item.key]);
        input.addEventListener('input', () => {
          const v = Number(input.value);
          out.textContent = fmt(v);
          params[item.key] = v;
          onChange(item.key, v, { level: LEVEL_KEYS.has(item.key) });
        });
        row.append(input, out);
      } else if (item.type === 'color') {
        const input = document.createElement('input');
        input.type = 'color';
        input.value = params[item.key];
        input.addEventListener('input', () => {
          params[item.key] = input.value;
          onChange(item.key, input.value, { level: false });
        });
        row.appendChild(input);
      } else if (item.type === 'file') {
        const wrap = document.createElement('div');
        wrap.className = 'file';
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        const clear = button('清除', () => {
          params[item.key] = null;
          input.value = '';
          status.textContent = '使用默认';
          onChange(item.key, null, { level: false });
        });
        const status = document.createElement('small');
        status.textContent = params[item.key] ? '已导入' : '使用默认';
        input.addEventListener('change', () => {
          const file = input.files[0];
          if (!file) return;
          // 本地文件用 object URL 引用,不上传
          const url = URL.createObjectURL(file);
          params[item.key] = url;
          status.textContent = file.name;
          onChange(item.key, url, { level: false });
        });
        wrap.append(input, clear, status);
        row.appendChild(wrap);
      }
      section.appendChild(row);
    }
    container.appendChild(section);
  }
}

function button(text, fn) {
  const b = document.createElement('button');
  b.textContent = text;
  b.addEventListener('click', fn);
  return b;
}

function fmt(v) {
  return Number.isInteger(v) ? String(v) : Number(v).toFixed(2);
}

export function resetParams(params) {
  Object.assign(params, structuredClone(DEFAULTS));
}
