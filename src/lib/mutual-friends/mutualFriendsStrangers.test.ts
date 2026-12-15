import { describe, expect, it } from 'vitest';

import { MUTUAL_GRAPH_EMPTY_USER_ID } from './mutualFriendsSettings';
import { mutualFriendIdsOf } from './mutualFriendsStrangers';

describe('mutualFriendIdsOf', () => {
    it('keeps disclosed mutual friend ids once in response order', () => {
        expect(
            mutualFriendIdsOf([
                { id: ' usr_b ' },
                { id: MUTUAL_GRAPH_EMPTY_USER_ID },
                { id: 'usr_a' },
                { id: 'usr_b' },
                {}
            ])
        ).toEqual(['usr_b', 'usr_a']);
    });
});
