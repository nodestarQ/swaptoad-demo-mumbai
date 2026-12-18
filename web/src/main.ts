import { mount } from 'svelte'
// self-hosted, see index.html. Only the weights app.css uses
import '@fontsource/fredoka/400.css'
import '@fontsource/fredoka/500.css'
import '@fontsource/fredoka/600.css'
import '@fontsource/fredoka/700.css'
import '@fontsource/nunito/400.css'
import '@fontsource/nunito/600.css'
import '@fontsource/nunito/700.css'
import '@fontsource/nunito/800.css'
import '@fontsource/dm-mono/400.css'
import '@fontsource/dm-mono/500.css'
import './app.css'
import App from './App.svelte'
import { startTilt } from './lib/tilt'

startTilt()

export default mount(App, { target: document.getElementById('app')! })
