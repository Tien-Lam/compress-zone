import { render } from 'preact';
import { App } from './app.tsx';
import { text } from './text.ts';
const { accept } = document.documentElement.dataset;
render(<App around={{ title: document.querySelector('h1')?.textContent ?? text.title, accept, about: document.getElementById('about'), home: !accept }} />, document.getElementById('app')!);
