import { SatoruPlayer, type PlayerConfig } from '../src/player';
import './style.css';

document.querySelector('#app')!.innerHTML = `
<header><a class="brand" href="/">satoru <span>/ player</span></a><div class="header-actions"><button id="remote" aria-pressed="true">Modo TV</button><button id="edit-config">Configuración JSON</button></div></header>
<main><div id="player"></div><div class="player-status"><span id="status" role="status">Preparando reproductor…</span><span>Flechas: navegar · OK: seleccionar · Atrás: cerrar</span></div>
<section id="configuration"><div class="config-intro"><h1>Un reproductor. Tu configuración.</h1><p>Pega tu JSON para cambiar el logo, video, servidores, episodios y miniaturas WebVTT.</p><p class="demo-note">Las pistas se detectan en el archivo. No se declaran idiomas ficticios en el JSON. Las miniaturas se detectan cuando la fuente las anuncia. Si no hay, se generan solo para la zona visible. <code>thumbnailVtt</code> es opcional.</p><div id="track-info" aria-live="polite"></div></div>
<form id="config-form"><label for="config-json">Configuración JSON</label><textarea id="config-json" rows="23" spellcheck="false" aria-describedby="config-error"></textarea><div class="form-actions"><span id="config-error" role="alert"></span><button class="apply" type="submit">Aplicar configuración</button></div></form></section>
<footer>Un solo reproductor · Controles Satoru · Motor de archivos Movi Player · HLS bajo demanda</footer></main>`;
const editor = document.querySelector<HTMLTextAreaElement>('#config-json')!;
const status = document.querySelector('#status')!;
const player = new SatoruPlayer(document.querySelector('#player')!, {
  tv: true,
  onBack: () => document.querySelector('#configuration')!.scrollIntoView({ behavior: 'smooth' }),
  onFavorite: favorite => { status.textContent = favorite ? 'Agregado a tu lista en esta sesión' : 'Eliminado de tu lista'; },
  onTracks: tracks => { document.querySelector('#track-info')!.textContent = `Detectados: ${tracks.audio} audios · ${tracks.subtitles} subtítulos`; },
  onError: message => { status.textContent = message; }
});
let tv = true;
async function apply(config: unknown) {
  document.querySelector('#config-error')!.textContent = '';
  try {
    await player.configure(config);
    const value = config as PlayerConfig;
    if (value.tv !== undefined) tv = value.tv;
    document.querySelector('#remote')!.setAttribute('aria-pressed', String(tv));
    status.textContent = 'Configuración aplicada';
  } catch (error) { document.querySelector('#config-error')!.textContent = (error as Error).message; }
}
document.querySelector('#config-form')!.addEventListener('submit', event => { event.preventDefault(); try { void apply(JSON.parse(editor.value)); } catch { document.querySelector('#config-error')!.textContent = 'JSON inválido. Revisa comillas y comas.'; } });
document.querySelector('#edit-config')!.addEventListener('click', () => { document.querySelector('#configuration')!.scrollIntoView({ behavior: 'smooth' }); editor.focus({ preventScroll: true }); });
document.querySelector('#remote')!.addEventListener('click', () => { tv = !tv; player.setTVMode(tv); document.querySelector('#remote')!.setAttribute('aria-pressed', String(tv)); if (tv) document.querySelector<HTMLElement>('.sp-play')!.focus(); });
async function initialize() {
  try { const response = await fetch('/config/player.json'); if (!response.ok) throw new Error('No se pudo cargar el JSON del reproductor.');
    const config = await response.json(); editor.value = JSON.stringify(config, null, 2); await apply(config);
  } catch (error) { status.textContent = (error as Error).message; }
}
void initialize();
window.addEventListener('pagehide', () => player.destroy());
