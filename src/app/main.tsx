import { render } from 'preact';
import { App } from './app.tsx';
import { text } from './text.ts';
const { accept, mode } = document.documentElement.dataset;
render(<App around={{ title: document.querySelector('h1')?.textContent ?? text.title, accept, mode: mode === 'limit' ? mode : undefined, about: document.getElementById('about'), home: !accept }} />, document.getElementById('app')!);
