import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { AppComponent } from './app';
import { ProjectStore } from './core/state/project.store';

describe('AppComponent', () => {
  it('renders welcome screen by default and transitions to studio workspace', async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
    }).compileComponents();

    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Cinetyr Studio');

    const store = TestBed.inject(ProjectStore);
    store.loadDemoProject();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Media Bin');
    expect(fixture.nativeElement.textContent).toContain('Timeline');
    expect(fixture.nativeElement.textContent).toContain('Timing & Fades');
    expect(fixture.nativeElement.textContent).toContain('Compositing & Transform');
  });
});
