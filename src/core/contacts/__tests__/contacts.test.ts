import { addContact, ContactsError, findContact, parseContacts, removeContact, updateContact } from '../contacts';

// Public development addresses (Hardhat/Foundry), no real funds.
const A = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const B = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

describe('address book', () => {
  it('adds, finds, edits and removes', () => {
    let l = addContact([], { id: 'c1', address: A.toLowerCase(), name: ' お店 ', now: 1 });
    expect(l[0]).toMatchObject({ address: A, name: 'お店', trusted: false, icon: 'user' });
    expect(findContact(l, A)?.id).toBe('c1');
    expect(() => addContact(l, { id: 'c2', address: A, name: 'x', now: 2 })).toThrow(new ContactsError('duplicate'));
    expect(() => addContact(l, { id: 'c2', address: '0x12', name: 'x', now: 2 })).toThrow(ContactsError);
    expect(() => addContact(l, { id: 'c2', address: B, name: '  ', now: 2 })).toThrow(ContactsError);
    l = updateContact(l, 'c1', { trusted: true, name: '店' });
    expect(l[0]).toMatchObject({ trusted: true, name: '店' });
    expect(removeContact(l, 'c1')).toEqual([]);
  });

  it('cleans saved data', () => {
    const parsed = parseContacts([{ id: 'c1', address: A, name: 'x', icon: 'nope', color: 'gray', trusted: 'yes' }, { id: 2 }]);
    expect(parsed).toEqual([{ id: 'c1', address: A, name: 'x', icon: 'user', color: 'blue', trusted: false, createdAt: 0 }]);
  });
});
