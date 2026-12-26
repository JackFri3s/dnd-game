import { Icon, type IconName } from '../components/Icon.tsx';
import { CarryOver, InstallInvite } from '../components/Install.tsx';
import { installed } from '../install.ts';
import { lastGame } from '../lastGame.ts';
import { GoBackTo } from './GoBack.tsx';

/** One way to play: a card with an icon, a title and one plain line. */
function Way({ href, icon, title, text, lead, testId }: { href: string; icon: IconName; title: string; text: string; lead?: 'phone' | 'desk'; testId: string }) {
  return (
    <a className={`card choice way ${lead ? `lead-${lead}` : ''}`} href={href} data-testid={testId}>
      <span className="icon-ring" aria-hidden="true">
        <Icon name={icon} size={22} />
      </span>
      <span className="grow">
        <strong>{title}</strong>
        <span className="way-text">{text}</span>
      </span>
      <Icon name="chevronRight" size={18} />
    </a>
  );
}

/**
 * The first page: what this is and the three ways in. On a phone it's one sheet, players
 * first; on a big screen an open book, starting a game here first.
 */
export function Home() {
  const last = lastGame();
  return (
    <main className="sheet-desk home">
      <div className="book">
        <section className="sheet-page book-left">
          <h1 className="wordmark">DND</h1>
          <p className="lede">
            Play Dungeons &amp; Dragons together at one table. The map lies on a shared screen, each player holds their character on a phone, and the Dungeon Master runs it all
            from a tablet or laptop.
          </p>
          <p className="lede fine">Best with a TV or big monitor on or by the table, and a phone for each player.</p>
        </section>
        <section className="sheet-page book-right">
          <div className="phone-only home-head">
            <h1 className="wordmark">DND</h1>
            <p className="lede">Play Dungeons &amp; Dragons together at one table: the map on a shared screen, your character on your phone.</p>
          </div>
          <h1 className="page-title desk-only">How do you want to play?</h1>
          <hr />
          {last && (
            <a className="text-button home-back" href={`/${last.role === 'dm' ? 'dm' : 'join'}?code=${last.code}`} data-testid="home-back">
              <GoBackTo name={last.name} code={last.code} />
            </a>
          )}
          <InstallInvite />
          {installed() && <CarryOver button />}
          <nav className="ways">
            <Way href="/join" icon="phone" title="Join as a player" text="Use the code shown on the Main Screen." testId="home-player" lead="phone" />
            <Way href="/dm" icon="crown" title="I am the Dungeon Master" text="Run the game from a tablet or laptop." testId="home-dm" />
            <Way href="/table" icon="screen" title="Start a game here" text="This screen becomes the Main Screen: the map everyone sees." testId="home-table" lead="desk" />
          </nav>
          <div className="grow" />
          <hr />
          <footer className="sheet-foot">
            <a className="text-button" href="/settings" data-testid="home-settings">Settings</a>
            <span className="fine">
              Uses the free D&amp;D rules: SRD 5.2.1 by Wizards of the Coast LLC, <a href="https://creativecommons.org/licenses/by/4.0/legalcode">CC BY 4.0</a>
            </span>
          </footer>
        </section>
      </div>
    </main>
  );
}
