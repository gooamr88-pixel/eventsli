import { preferFrom } from '../src/lib/interests';

describe('preferFrom', () => {
  it('ranks booked kinds above saved ones, most first, at most five', () => {
    const booked = [{ category: 'music' }, { category: 'music' }, { category: 'comedy' }];
    const saved = [{ category: 'food_drink' }, { category: 'food_drink' }, { category: 'food_drink' }, { category: 'sports' }];
    expect(preferFrom(booked, saved)).toBe('music,food_drink,comedy,sports');
  });

  it('is undefined when nothing is known, so the server ranks on quality and timing alone', () => {
    expect(preferFrom([], [])).toBeUndefined();
    expect(preferFrom([null, { category: null }])).toBeUndefined();
  });

  it('keeps only category-shaped values, never anything that could break the URL', () => {
    expect(preferFrom([{ category: 'music' }, { category: 'a,b' }, { category: 'x y' }])).toBe('music');
  });

  it('caps the list at five', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((category) => ({ category }));
    expect(preferFrom(many)!.split(',')).toHaveLength(5);
  });
});
