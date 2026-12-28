import { languageMenu, t, translatePage } from '../i18n';
import { $ } from './dom';
import { Sound } from '../session/audio';
import { Login } from './login';
import { askMicrophone } from '../session/microphone';
import { askClipboard } from '../session/page-clipboard';
import { Screens } from '../session/screens';
import { Session } from '../session/session';

translatePage();
languageMenu($<HTMLSelectElement>('language'));
const login = new Login();
login.onsubmit = async (request) => {
  let cancelled = false;
  login.oncancel = () => {
    cancelled = true;
    login.show('ask');
  };
  login.show('busy');
  const sound = new Sound(); // here, while the click still counts
  await askClipboard();
  const microphone = request.microphone && (await askMicrophone());
  let screens: Screens;
  try {
    screens = await Screens.open(request.fullscreen, request.allScreens);
  } catch (e) {
    sound.close();
    if (document.fullscreenElement) await document.exitFullscreen();
    // most often: answering a permission question took longer than the click is valid for
    login.show('ask', e instanceof DOMException ? t.clickAgainForFullscreen : (e as Error).message);
    return;
  }
  if (cancelled) {
    sound.close();
    screens.close();
    if (document.fullscreenElement) void document.exitFullscreen();
    return;
  }
  new Session(request, login, screens, sound, microphone);
};
