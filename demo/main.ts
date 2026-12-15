import { SatoruPlayer, type PlayerConfig, type Source } from '../src/player';
import './style.css';

const clips: Source[] = [1, 2, 3].map(i => ({
  src: `/media/clip-${i}.mkv`, type: 'mkv', title: `Sintel · clip de prueba ${i}`,
  titleLogo: '/media/title.svg', poster: `/previews/episode-${i === 1 ? '01' : i === 2 ? '04' : '08'}.jpg`,
  metadata: [`Clip ${i} de 3`, 'MKV', 'Demo'],
  ...(i === 2 ? { thumbnailVtt: '/previews/episode.vtt' } : {})
}));
const demo: PlayerConfig = { kind: 'series', tv: true, source: clips[1], servers: [{ label: 'Principal · demo local', source: clips[1] }], series: { episodes: clips, index: 1 } };
const movie: Source = {
  src: 'https://cold-eu-par-2.gofile.io/download/direct/8c6585ca-ec63-4d76-bf28-b6e2b4bc2fc8/335984%20-%20Blade%20Runner%202049%20(2017).BDrip%201080p%20(Spanish-English%2BSubs).mkv?inline=true',
  type: 'mkv', title: 'Blade Runner 2049', metadata: ['2017', 'MKV', '1080p']
};

document.querySelector('#app')!.innerHTML = `
<header><a class="brand" href="/">satoru <span>/ player</span></a><div class="header-actions"><button id="remote" aria-pressed="true">Modo TV</button><button id="edit-config">Configuración JSON</button></div></header>
<main><div id="player"></div><div class="player-status"><span id="status" role="status">Preparando reproductor…</span><span>Flechas: navegar · OK: seleccionar · Atrás: cerrar</span></div>
<section id="configuration"><div class="config-intro"><h1>Un reproductor. Tu configuración.</h1><p>Pega tu JSON para cambiar el logo, video, servidores, episodios y miniaturas WebVTT.</p><label for="example">Ejemplo de configuración</label><select id="example"><option value="demo">Demo completa · episodios y pistas</option><option value="movie">Tu enlace MKV · Gofile</option><option value="hls">Stream HLS · calidad adaptable</option></select><p class="demo-note">La demo usa fragmentos del tráiler de Sintel. Incluye el audio original en inglés, una pista ES con un tono de prueba y subtítulos de demostración; no es un doblaje español.</p><p class="demo-note">Las pistas se detectan en el archivo. No se declaran idiomas ficticios en el JSON. Las miniaturas usan <code>thumbnailVtt</code>; los sprites admiten <code>#xywh=x,y,w,h</code>.</p><div id="track-info" aria-live="polite"></div></div>
<form id="config-form"><label for="config-json">Configuración JSON</label><textarea id="config-json" rows="23" spellcheck="false" aria-describedby="config-error"></textarea><div class="form-actions"><span id="config-error" role="alert"></span><button class="apply" type="submit">Aplicar configuración</button></div></form></section>
<footer>Un solo reproductor · Controles Satoru · Motor de archivos Movi Player · HLS bajo demanda<span>Sintel © Blender Foundation · CC BY 3.0</span></footer></main>`;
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
function example(value: string): PlayerConfig {
  if (value === 'movie') return { kind: 'movie', tv: true, source: movie, servers: [{ label: 'Gofile · EU París', source: movie }] };
  if (value === 'hls') return { kind: 'movie', tv: true, source: { src: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', type: 'hls', title: 'Big Buck Bunny', metadata: ['HLS', 'Calidad adaptable'] } };
  return demo;
}
document.querySelector('#example')!.addEventListener('change', event => { const config = example((event.target as HTMLSelectElement).value); editor.value = JSON.stringify(config, null, 2); void apply(config); });
document.querySelector('#config-form')!.addEventListener('submit', event => { event.preventDefault(); try { void apply(JSON.parse(editor.value)); } catch { document.querySelector('#config-error')!.textContent = 'JSON inválido. Revisa comillas y comas.'; } });
document.querySelector('#edit-config')!.addEventListener('click', () => { document.querySelector('#configuration')!.scrollIntoView({ behavior: 'smooth' }); editor.focus({ preventScroll: true }); });
document.querySelector('#remote')!.addEventListener('click', () => { tv = !tv; player.setTVMode(tv); document.querySelector('#remote')!.setAttribute('aria-pressed', String(tv)); if (tv) document.querySelector<HTMLElement>('.sp-play')!.focus(); });
editor.value = JSON.stringify(demo, null, 2);
void apply(demo);
window.addEventListener('pagehide', () => player.destroy());
