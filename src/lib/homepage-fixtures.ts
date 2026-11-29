export interface PassageFixture {
  slug: string;
  body: string;
  author: string;
  work: string;
  title?: string;
  context?: string;
}

export interface AuthorSpotlightFixture {
  name: string;
  slug: string;
  lifespan: string;
  passages: PassageFixture[];
}

export interface BookshelfFixture {
  title: string;
  slug: string;
  author: string;
  passages: PassageFixture[];
}

export const featuredPassage: PassageFixture = {
  slug: 'he-who-fights-with-monsters',
  body: 'He who fights with monsters should be careful lest he thereby become a monster. And if thou gaze long into an abyss, the abyss will also gaze into thee.',
  author: 'Friedrich Nietzsche',
  work: 'Beyond Good and Evil',
};

export const longReading: PassageFixture = {
  slug: 'where-i-lived-and-what-i-lived-for',
  title: 'To live deliberately',
  body: `I went to the woods because I wished to live deliberately, to front only the essential facts of life, and see if I could not learn what it had to teach, and not, when I came to die, discover that I had not lived.

I did not wish to live what was not life, living is so dear; nor did I wish to practise resignation, unless it was quite necessary. I wanted to live deep and suck out all the marrow of life, to live so sturdily and Spartan-like as to put to rout all that was not life, to cut a broad swath and shave close, to drive life into a corner, and reduce it to its lowest terms, and, if it proved to be mean, why then to get the whole and genuine meanness of it, and publish its meanness to the world; or if it were sublime, to know it by experience, and be able to give a true account of it in my next excursion.`, 
  author: 'Henry David Thoreau',
  work: 'Walden',
};

export const subject = {
  name: 'Freedom',
  slug: 'freedom',
  passages: [
    {
      slug: 'man-is-born-free',
      body: 'Man is born free; and everywhere he is in chains.',
      author: 'Jean-Jacques Rousseau',
      work: 'The Social Contract',
    },
    {
      slug: 'the-only-freedom',
      body: 'The only freedom which deserves the name is that of pursuing our own good in our own way.',
      author: 'John Stuart Mill',
      work: 'On Liberty',
    },
  ] satisfies PassageFixture[],
};

export const authorSpotlight: AuthorSpotlightFixture = {
  name: 'Emily Dickinson',
  slug: 'emily-dickinson',
  lifespan: '1830–1886',
  passages: [
    {
      slug: 'forever-is-composed-of-nows',
      body: 'Forever—is composed of Nows—',
      author: 'Emily Dickinson',
      work: 'Poems',
    },
    {
      slug: 'if-i-can-stop-one-heart-from-breaking',
      body: `If I can stop one Heart from breaking
I shall not live in vain
If I can ease one Life the Aching
Or cool one Pain
Or help one fainting Robin
Unto his Nest again
I shall not live in Vain.`, 
      author: 'Emily Dickinson',
      work: 'Poems',
    },
  ],
};

export const bookshelf: BookshelfFixture = {
  title: 'Essays: First Series',
  slug: 'essays-first-series',
  author: 'Ralph Waldo Emerson',
  passages: [
    {
      slug: 'nothing-can-bring-you-peace',
      body: 'Nothing can bring you peace but yourself. Nothing can bring you peace but the triumph of principles.',
      author: 'Ralph Waldo Emerson',
      work: 'Self-Reliance',
    },
    {
      slug: 'whoso-would-be-a-man',
      body: 'Whoso would be a man must be a nonconformist.',
      author: 'Ralph Waldo Emerson',
      work: 'Self-Reliance',
    },
  ],
};

export const recentPassages: PassageFixture[] = [
  {
    slug: 'limits-of-my-language',
    body: 'The limits of my language mean the limits of my world.',
    author: 'Ludwig Wittgenstein',
    work: 'Tractatus Logico-Philosophicus',
  },
  {
    slug: 'all-happy-families',
    body: 'All happy families are alike; each unhappy family is unhappy in its own way.',
    author: 'Leo Tolstoy',
    work: 'Anna Karenina',
  },
  {
    slug: 'truth-universally-acknowledged',
    body: 'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.',
    author: 'Jane Austen',
    work: 'Pride and Prejudice',
  },
  {
    slug: 'nothing-good-or-bad',
    body: 'There is nothing either good or bad, but thinking makes it so.',
    author: 'William Shakespeare',
    work: 'Hamlet',
  },
  {
    slug: 'world-in-a-grain-of-sand',
    body: `To see a World in a Grain of Sand
And a Heaven in a Wild Flower
Hold Infinity in the palm of your hand
And Eternity in an hour.`, 
    author: 'William Blake',
    work: 'Auguries of Innocence',
  },
  {
    slug: 'room-of-her-own',
    body: 'A woman must have money and a room of her own if she is to write fiction.',
    author: 'Virginia Woolf',
    work: 'A Room of One’s Own',
  },
  {
    slug: 'call-me-ishmael',
    body: 'Call me Ishmael.',
    author: 'Herman Melville',
    work: 'Moby-Dick',
  },
  {
    slug: 'hope-is-the-thing-with-feathers',
    body: `“Hope” is the thing with feathers—
That perches in the soul—`, 
    author: 'Emily Dickinson',
    work: 'Poems',
  },
  {
    slug: 'books-are-the-treasured-wealth',
    body: 'Books are the treasured wealth of the world and the fit inheritance of generations and nations.',
    author: 'Henry David Thoreau',
    work: 'Walden',
  },
  {
    slug: 'not-all-those-who-wander',
    body: 'Not all those who wander are lost.',
    author: 'J. R. R. Tolkien',
    work: 'The Fellowship of the Ring',
  },
];
