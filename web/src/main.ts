import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import { startTilt } from './lib/tilt'

startTilt()

export default mount(App, { target: document.getElementById('app')! })
