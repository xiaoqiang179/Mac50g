import { installLanguage } from './i18n'
import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

installLanguage(window)
createApp(App).mount('#app')
