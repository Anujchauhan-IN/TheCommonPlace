import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');

describe('Save draft navigation', () => {
  const edit = read('src/pages/admin/excerpts/[id]/edit.astro');
  const compose = read('src/pages/admin/excerpts/new.astro');
  const binding = read('src/lib/autosave/editor-binding.ts');

  it('returns a saved draft to the Drafts directory and leaves failures in the editor', () => {
    expect(edit).toContain("params.set('status','draft');return Astro.redirect(`/admin/excerpts?${params}`,303)");
    expect(compose).toContain("new URLSearchParams({saved:'created',status:'draft'})");
    expect(compose).toContain('return Astro.redirect(`/admin/excerpts?${params}`,303)');
    // Only a successful commit redirects; a failed one renders the submitted values with the message.
    expect(edit).toMatch(/values=result\.values;fieldErrors=result\.fieldErrors\?\?\{\};message=result\.message\?\?null;/);
    expect(edit.indexOf('if(result.ok)')).toBeGreaterThan(edit.indexOf('values=result.values'));
  });

  it('keeps autosave in the editor and waits for pending saves before submitting once', () => {
    const submit = binding.slice(binding.indexOf("form.addEventListener('submit'"), binding.indexOf('const removeDraft'));
    expect(submit).toContain('if (submitting) return;');
    expect(submit.indexOf('await engine.flush()')).toBeLessThan(submit.indexOf('form.requestSubmit'));
    expect(submit).toContain("set('mutation_id', crypto.randomUUID())");
    expect(submit).not.toMatch(/window\.location\.(assign|replace)\([^)]*admin\/excerpts\?/);
  });

  it('reserves /new for composition: an excerpt that already exists is edited on its own page', () => {
    expect(compose).toContain("return Astro.redirect(`/admin/excerpts/${excerptId}/edit`,303)");
    expect(compose).toContain("if(existing.data)return Astro.redirect(`/admin/excerpts/${excerptId}/edit`,303)");
  });
});
