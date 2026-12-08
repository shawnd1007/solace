const text = (value, marks) => ({ type: 'text', text: value, ...(marks && { marks }) })
const paragraph = (...children) => ({
  type: 'paragraph',
  content: children.map(child => typeof child === 'string' ? text(child) : child),
})
const heading = value => ({ type: 'heading', attrs: { level: 2 }, content: [text(value)] })
const link = (label, href) => text(label, [{ type: 'link', attrs: { href } }])
const linkCard = (title, href, description) => ({ type: 'linkCard', attrs: { title, href, description } })
const bold = value => text(value, [{ type: 'bold' }])
const doc = (...content) => ({ type: 'doc', content })
const tasks = (...items) => ({
  type: 'taskList',
  content: items.map(value => ({
    type: 'taskItem',
    attrs: { checked: false },
    content: [paragraph(value)],
  })),
})
export const starterFolders = [
  { id: 'inbox', name: 'Inbox', parentId: null },
  { id: 'start-here', name: 'Start Here', parentId: null },
  { id: 'work', name: 'Work', parentId: null },
  { id: 'personal', name: 'Personal', parentId: null },
  { id: 'saved-links', name: 'Saved Links', parentId: 'personal' },
]

export const starterNotes = [
  {
    id: 'welcome',
    folderId: 'start-here',
    title: 'Welcome to Solace',
    icon: '🌿',
    starred: true,
    content: doc(
      paragraph('A quiet home for the things you want to keep. Write a quick thought, keep a running list, or give a whole project its own folder.'),
      heading('Capture first'),
      paragraph('Copy a draft, checklist, or links and choose ', bold('Paste from ChatGPT'), '. Save it to Inbox, then move the note into a folder when you’re ready to sort it.'),
      heading('Make it yours'),
      paragraph('Use ', bold('/'), ' in a blank block for headings, lists, and checklists. Try the ', link('wardrobe checklist', '#note/wardrobe'), ' or the ', link('backpack shortlist', '#note/backpacks'), ' to see how a note can grow.'),
    ),
  },
  {
    id: 'wardrobe',
    folderId: 'work',
    title: 'Business Casual Wardrobe',
    icon: '👔',
    starred: false,
    content: doc(
      paragraph('Plan a small set of outfits for the office. Start with pieces that fit well and work together.'),
      heading('Start with the essentials'),
      tasks(
        'Try on navy and charcoal chinos.',
        'Find two button-downs in white, light blue, or a subtle pattern.',
        'Pick dark loafers or clean leather sneakers after checking the office dress code.',
        'Get a belt that matches the shoes.',
        'Try one lightweight layer for the office.',
      ),
      heading('Fit notes'),
      paragraph('Write down the sizes that fit well in each brand before ordering extras.'),
    ),
  },
  {
    id: 'backpacks',
    folderId: 'saved-links',
    title: 'Work Backpack Shortlist',
    icon: '🎒',
    starred: false,
    content: doc(
      paragraph('A sample shortlist for comparing bags that fit a laptop, charger, and water bottle.'),
      heading('Bags to compare'),
      linkCard('Commuter backpack', 'https://example.com/commuter-backpack', 'A clean commuter shape with an external bottle pocket.'),
      linkCard('Everyday laptop pack', 'https://example.com/laptop-pack', 'More room to organize chargers and other small items.'),
      paragraph('Before buying, check the laptop sleeve dimensions and whether the front pocket is easy to reach on the commute.'),
    ),
  },
]
