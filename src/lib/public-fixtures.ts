export interface AuthorFixture {
  id?: string;
  slug: string;
  name: string;
  lifespan?: string;
}

export interface BookFixture {
  id?: string;
  slug: string;
  title: string;
  authorSlugs: string[];
  workType: 'book' | 'essay' | 'letter' | 'speech' | 'poem' | 'article' | 'collection' | 'other' | 'play';
  publicationLabel?: string;
}

export interface ExcerptFixture {
  id?: string;
  slug: string;
  title?: string;
  body: string;
  authorSlug: string;
  authorSlugs?: string[];
  /** Every attributed author, in the work's order. */
  authors?: Attribution[];
  authorName?: string;
  bookSlug: string;
  bookTitle?: string;
  sourceTitle?: string;
  pageReference?: string;
  sourceUrl?: string;
  topicSlugs: string[];
  chapter?: string;
  edition?: string;
  translator?: string;
  context?: string;
  publishedOrder: number;
  /** The stored publication time, kept at full precision for paging. */
  publishedAt?: string;
}

export interface Attribution { slug: string; name: string }

export const attributedAuthors = (excerpt: ExcerptFixture, fallback: Attribution): Attribution[] => excerpt.authors?.length ? excerpt.authors : [fallback];
/** True for the explicit author, or otherwise for any author of the work. */
export const isAttributedTo = (excerpt: ExcerptFixture, authorSlug: string | undefined): boolean =>
  Boolean(authorSlug) && (excerpt.authorSlugs ?? [excerpt.authorSlug]).includes(authorSlug as string);
export const authorLine = (authors: Attribution[]): string => authors.map((author) => author.name).join(', ');

export interface TopicFixture {
  id?: string;
  slug: string;
  name: string;
  description: string;
  icon: 'freedom' | 'justice' | 'society' | 'love' | 'self' | 'nature' | 'time' | 'death' | 'knowledge' | 'morality' | 'power' | 'civilisation';
}

export const authors: AuthorFixture[] = [
  { slug: 'jane-austen', name: 'Jane Austen', lifespan: '1775–1817' },
  { slug: 'william-blake', name: 'William Blake', lifespan: '1757–1827' },
  { slug: 'emily-dickinson', name: 'Emily Dickinson', lifespan: '1830–1886' },
  { slug: 'ralph-waldo-emerson', name: 'Ralph Waldo Emerson', lifespan: '1803–1882' },
  { slug: 'herman-melville', name: 'Herman Melville', lifespan: '1819–1891' },
  { slug: 'john-stuart-mill', name: 'John Stuart Mill', lifespan: '1806–1873' },
  { slug: 'friedrich-nietzsche', name: 'Friedrich Nietzsche', lifespan: '1844–1900' },
  { slug: 'jean-jacques-rousseau', name: 'Jean-Jacques Rousseau', lifespan: '1712–1778' },
  { slug: 'william-shakespeare', name: 'William Shakespeare', lifespan: '1564–1616' },
  { slug: 'henry-david-thoreau', name: 'Henry David Thoreau', lifespan: '1817–1862' },
  { slug: 'j-r-r-tolkien', name: 'J. R. R. Tolkien', lifespan: '1892–1973' },
  { slug: 'leo-tolstoy', name: 'Leo Tolstoy', lifespan: '1828–1910' },
  { slug: 'ludwig-wittgenstein', name: 'Ludwig Wittgenstein', lifespan: '1889–1951' },
  { slug: 'virginia-woolf', name: 'Virginia Woolf', lifespan: '1882–1941' },
];

export const books: BookFixture[] = [
  { slug: 'anna-karenina', title: 'Anna Karenina', authorSlugs: ['leo-tolstoy'], workType: 'book', publicationLabel: '1878' },
  { slug: 'a-room-of-ones-own', title: 'A Room of One’s Own', authorSlugs: ['virginia-woolf'], workType: 'essay', publicationLabel: '1929' },
  { slug: 'auguries-of-innocence', title: 'Auguries of Innocence', authorSlugs: ['william-blake'], workType: 'poem' },
  { slug: 'beyond-good-and-evil', title: 'Beyond Good and Evil', authorSlugs: ['friedrich-nietzsche'], workType: 'book', publicationLabel: '1886' },
  { slug: 'essays-first-series', title: 'Essays: First Series', authorSlugs: ['ralph-waldo-emerson'], workType: 'collection', publicationLabel: '1841' },
  { slug: 'hamlet', title: 'Hamlet', authorSlugs: ['william-shakespeare'], workType: 'play' },
  { slug: 'moby-dick', title: 'Moby-Dick', authorSlugs: ['herman-melville'], workType: 'book', publicationLabel: '1851' },
  { slug: 'on-liberty', title: 'On Liberty', authorSlugs: ['john-stuart-mill'], workType: 'essay', publicationLabel: '1859' },
  { slug: 'poems-emily-dickinson', title: 'Poems', authorSlugs: ['emily-dickinson'], workType: 'collection' },
  { slug: 'pride-and-prejudice', title: 'Pride and Prejudice', authorSlugs: ['jane-austen'], workType: 'book', publicationLabel: '1813' },
  { slug: 'the-fellowship-of-the-ring', title: 'The Fellowship of the Ring', authorSlugs: ['j-r-r-tolkien'], workType: 'book', publicationLabel: '1954' },
  { slug: 'the-social-contract', title: 'The Social Contract', authorSlugs: ['jean-jacques-rousseau'], workType: 'book', publicationLabel: '1762' },
  { slug: 'tractatus-logico-philosophicus', title: 'Tractatus Logico-Philosophicus', authorSlugs: ['ludwig-wittgenstein'], workType: 'book', publicationLabel: '1921' },
  { slug: 'walden', title: 'Walden', authorSlugs: ['henry-david-thoreau'], workType: 'book', publicationLabel: '1854' },
];

export const topics: TopicFixture[] = [
  { slug: 'freedom', name: 'Freedom', description: 'Passages on liberty, independence, and the limits placed upon human action.', icon: 'freedom' },
  { slug: 'justice', name: 'Justice', description: 'Passages concerned with fairness, law, obligation, and right conduct.', icon: 'justice' },
  { slug: 'society', name: 'Society', description: 'Passages on life among others, institutions, custom, and belonging.', icon: 'society' },
  { slug: 'love', name: 'Love', description: 'Passages on affection, devotion, intimacy, and care.', icon: 'love' },
  { slug: 'the-self', name: 'The Self', description: 'Passages on identity, inward life, character, and self-knowledge.', icon: 'self' },
  { slug: 'nature', name: 'Nature', description: 'Passages on the living world, landscape, and human attention to it.', icon: 'nature' },
  { slug: 'time', name: 'Time', description: 'Passages on memory, change, duration, and the present moment.', icon: 'time' },
  { slug: 'death', name: 'Death', description: 'Passages on mortality, loss, endings, and what survives.', icon: 'death' },
  { slug: 'knowledge', name: 'Knowledge', description: 'Passages on learning, language, understanding, and uncertainty.', icon: 'knowledge' },
  { slug: 'morality', name: 'Morality', description: 'Passages on value, conscience, virtue, and moral judgment.', icon: 'morality' },
  { slug: 'power', name: 'Power', description: 'Passages on authority, strength, rule, and resistance.', icon: 'power' },
  { slug: 'civilisation', name: 'Civilisation', description: 'Passages on culture, history, institutions, and collective life.', icon: 'civilisation' },
];

export const excerpts: ExcerptFixture[] = [
  { slug: 'where-i-lived-and-what-i-lived-for', title: 'To live deliberately', body: `I went to the woods because I wished to live deliberately, to front only the essential facts of life, and see if I could not learn what it had to teach, and not, when I came to die, discover that I had not lived.

I did not wish to live what was not life, living is so dear; nor did I wish to practise resignation, unless it was quite necessary. I wanted to live deep and suck out all the marrow of life, to live so sturdily and Spartan-like as to put to rout all that was not life, to cut a broad swath and shave close, to drive life into a corner, and reduce it to its lowest terms, and, if it proved to be mean, why then to get the whole and genuine meanness of it, and publish its meanness to the world; or if it were sublime, to know it by experience, and be able to give a true account of it in my next excursion.`, authorSlug: 'henry-david-thoreau', bookSlug: 'walden', topicSlugs: ['nature', 'the-self', 'time'], chapter: 'Where I Lived, and What I Lived For', publishedOrder: 18 },
  { slug: 'he-who-fights-with-monsters', body: 'He who fights with monsters should be careful lest he thereby become a monster. And if thou gaze long into an abyss, the abyss will also gaze into thee.', authorSlug: 'friedrich-nietzsche', bookSlug: 'beyond-good-and-evil', topicSlugs: ['morality', 'power', 'the-self'], publishedOrder: 17 },
  { slug: 'man-is-born-free', body: 'Man is born free; and everywhere he is in chains.', authorSlug: 'jean-jacques-rousseau', bookSlug: 'the-social-contract', topicSlugs: ['freedom', 'society', 'power'], publishedOrder: 16 },
  { slug: 'the-only-freedom', body: 'The only freedom which deserves the name is that of pursuing our own good in our own way.', authorSlug: 'john-stuart-mill', bookSlug: 'on-liberty', topicSlugs: ['freedom', 'the-self'], publishedOrder: 15 },
  { slug: 'forever-is-composed-of-nows', body: 'Forever—is composed of Nows—', authorSlug: 'emily-dickinson', bookSlug: 'poems-emily-dickinson', topicSlugs: ['time', 'the-self'], publishedOrder: 14 },
  { slug: 'if-i-can-stop-one-heart-from-breaking', body: `If I can stop one Heart from breaking
I shall not live in vain
If I can ease one Life the Aching
Or cool one Pain
Or help one fainting Robin
Unto his Nest again
I shall not live in Vain.`, authorSlug: 'emily-dickinson', bookSlug: 'poems-emily-dickinson', topicSlugs: ['love', 'morality'], publishedOrder: 13 },
  { slug: 'hope-is-the-thing-with-feathers', body: `“Hope” is the thing with feathers—
That perches in the soul—`, authorSlug: 'emily-dickinson', bookSlug: 'poems-emily-dickinson', topicSlugs: ['the-self', 'nature'], publishedOrder: 12 },
  { slug: 'nothing-can-bring-you-peace', body: 'Nothing can bring you peace but yourself. Nothing can bring you peace but the triumph of principles.', authorSlug: 'ralph-waldo-emerson', bookSlug: 'essays-first-series', topicSlugs: ['the-self', 'morality'], chapter: 'Self-Reliance', publishedOrder: 11 },
  { slug: 'whoso-would-be-a-man', body: 'Whoso would be a man must be a nonconformist.', authorSlug: 'ralph-waldo-emerson', bookSlug: 'essays-first-series', topicSlugs: ['the-self', 'freedom'], chapter: 'Self-Reliance', publishedOrder: 10 },
  { slug: 'limits-of-my-language', body: 'The limits of my language mean the limits of my world.', authorSlug: 'ludwig-wittgenstein', bookSlug: 'tractatus-logico-philosophicus', topicSlugs: ['knowledge', 'the-self'], publishedOrder: 9 },
  { slug: 'all-happy-families', body: 'All happy families are alike; each unhappy family is unhappy in its own way.', authorSlug: 'leo-tolstoy', bookSlug: 'anna-karenina', topicSlugs: ['society', 'love'], publishedOrder: 8 },
  { slug: 'truth-universally-acknowledged', body: 'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.', authorSlug: 'jane-austen', bookSlug: 'pride-and-prejudice', topicSlugs: ['society', 'love'], publishedOrder: 7 },
  { slug: 'nothing-good-or-bad', body: 'There is nothing either good or bad, but thinking makes it so.', authorSlug: 'william-shakespeare', bookSlug: 'hamlet', topicSlugs: ['morality', 'the-self'], publishedOrder: 6 },
  { slug: 'world-in-a-grain-of-sand', body: `To see a World in a Grain of Sand
And a Heaven in a Wild Flower
Hold Infinity in the palm of your hand
And Eternity in an hour.`, authorSlug: 'william-blake', bookSlug: 'auguries-of-innocence', topicSlugs: ['nature', 'time'], publishedOrder: 5 },
  { slug: 'room-of-her-own', body: 'A woman must have money and a room of her own if she is to write fiction.', authorSlug: 'virginia-woolf', bookSlug: 'a-room-of-ones-own', topicSlugs: ['freedom', 'society'], publishedOrder: 4 },
  { slug: 'call-me-ishmael', body: 'Call me Ishmael.', authorSlug: 'herman-melville', bookSlug: 'moby-dick', topicSlugs: ['the-self'], publishedOrder: 3 },
  { slug: 'books-are-the-treasured-wealth', body: 'Books are the treasured wealth of the world and the fit inheritance of generations and nations.', authorSlug: 'henry-david-thoreau', bookSlug: 'walden', topicSlugs: ['knowledge', 'civilisation'], publishedOrder: 2 },
  { slug: 'not-all-those-who-wander', body: 'Not all those who wander are lost.', authorSlug: 'j-r-r-tolkien', bookSlug: 'the-fellowship-of-the-ring', topicSlugs: ['the-self', 'nature'], publishedOrder: 1 },
];

export const getAuthor = (slug: string) => authors.find((item) => item.slug === slug);
export const getBook = (slug: string) => books.find((item) => item.slug === slug);
export const getTopic = (slug: string) => topics.find((item) => item.slug === slug);
export const getExcerpt = (slug: string) => excerpts.find((item) => item.slug === slug);
export const getExcerptAuthor = (excerpt: ExcerptFixture) => getAuthor(excerpt.authorSlug)!;
export const getExcerptBook = (excerpt: ExcerptFixture) => getBook(excerpt.bookSlug)!;
export const getBookAuthors = (book: BookFixture) => book.authorSlugs.map((slug) => getAuthor(slug)!).filter(Boolean);
export const getExcerptsByAuthor = (slug: string) => excerpts.filter((item) => item.authorSlug === slug);
export const getExcerptsByBook = (slug: string) => excerpts.filter((item) => item.bookSlug === slug);
export const getExcerptsByTopic = (slug: string) => excerpts.filter((item) => item.topicSlugs.includes(slug));
