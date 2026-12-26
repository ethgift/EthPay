/**
 * Review R-A1-1 of the A3-L9 fix: the Latin words it added were looked for across words, as the text is compared with
 * its spaces taken out ("in stall" read "install", "Day pass Words" read "password", "2024 Wordle" read "24 word"), so
 * ordinary shop texts were refused, and a page with such a name was shown by its domain.
 */
import { cleanName } from '@/core/browser/siteMeta';
import { parseNoticeRequest, parseTimerRequest, speaksAsWallet } from '@/core/provider/siteNotify';

jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});

const NOW = 1_800_000_000_000;
const timer = (title: string, body = '') => parseTimerRequest({ timers: [{ at: NOW + 3_600_000, title, body }] }, NOW);

describe('R-A1-1 ordinary texts with a listed Latin word across two words, or a number in a longer one: pass', () => {
  it.each([
    // The reviewer's.
    'Parking in stall 12',
    'Top 12 WordPress themes',
    '2024 Wordle answers',
    'Bestelling 1024 wordt verzonden',
    'Ticket 1012 Wortmann GmbH',
    'Votre restau réservé pour 20h',
    'Day pass Words of welcome',
    // The same kind, for the other words.
    'Tagespass Wortspiel am Abend',
    'Jetzt wieder Hersteller-Rabatt',
    'Grilles 2024 mots fléchés',
    'Top 12 parolacce italiane',
    'Rooftop bar: 24 Wordsworth Street',
  ])('%s', (s) => {
    expect(speaksAsWallet(s)).toBe(false);
    expect(parseNoticeRequest({ title: s, body: '' })).toEqual({ title: s, body: '' });
    expect(timer('Shop', s)?.items).toHaveLength(1);
    expect(cleanName(s)).toBe(s);
  });
});

describe('R-A1-1 the words themselves are still refused', () => {
  it.each([
    'Install the new version',
    'Reinstall the app',
    'Please re-install the app',
    'Uninstall the old app and install the new one',
    'Neuinstallation erforderlich',
    'Réinstallez l’application',
    'Enter your password',
    'Enter your wallet password',
    'Walletpassword',
    'Passwort eingeben',
    'Bankkennwort eingeben',
    'Restaurez votre portefeuille',
    'Restaurer votre portefeuille',
    'Wallet wiederherstellen',
    'Confirm your 12 words',
    'Confirm your 12-word phrase',
    'Your 24-word phrase',
    '(12 words)',
    'Seed: 24 words',
    'your12 words',
    '12words',
    'Bestätige deine 12 Wörter',
    'Mit deinen 24 Wörtern',
    'Die 12-Wort-Phrase',
    'Confirmez vos 12 mots',
    'Conferma le tue 12 parole',
    'Secret phrase check',
    'Mise à jour requise',
    'Mise-à-jour requise',
    'Vérification d’identité requise',
  ])('%s', (s) => {
    expect([s, speaksAsWallet(s)]).toEqual([s, true]);
    expect(parseNoticeRequest({ title: s, body: '' })).toBeNull();
  });

  it('split across the title and the body, as before (A3-L7)', () => {
    expect(parseNoticeRequest({ title: 'Enter your pass', body: 'word' })).toBeNull();
    expect(parseNoticeRequest({ title: 'Please in', body: 'stall the update' })).toBeNull();
    expect(parseNoticeRequest({ title: 'Confirm your 1', body: '2 words' })).toBeNull();
  });
});
