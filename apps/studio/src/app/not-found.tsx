import Link from 'next/link';
import { ScenarioNav } from './components/Chrome';

export default function NotFound() {
  return (
    <div className="st-layout">
      <ScenarioNav />
      <main id="main" className="st-main st-home">
        <section className="st-hero">
          <p className="st-eyebrow">Not found</p>
          <h1>There is no Studio page here</h1>
          <p className="st-lead">The scenario may have moved. Every scenario is listed on the overview.</p>
          <div className="st-hero-actions">
            <Link href="/" className="st-button st-button--primary">All scenarios</Link>
          </div>
        </section>
      </main>
    </div>
  );
}
