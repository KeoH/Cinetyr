import { describe, expect, it, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { I18nService, LANGUAGE_STORAGE_KEY } from './i18n.service';

describe('I18nService', () => {
  beforeEach(() => {
    localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    TestBed.configureTestingModule({});
  });

  it('defaults to English and switches to Spanish with persistence', () => {
    const svc = TestBed.inject(I18nService);
    expect(svc.language()).toBe('en');
    expect(svc.t('menu.file')).toBe('File');

    svc.setLanguage('es');
    expect(svc.language()).toBe('es');
    expect(svc.t('menu.file')).toBe('Archivo');
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('es');
  });

  it('interpolates parameters cleanly', () => {
    const svc = TestBed.inject(I18nService);
    svc.setLanguage('en');
    expect(svc.t('media.missingFrames', { count: 4 })).toBe('4 missing frame(s)');
  });
});
