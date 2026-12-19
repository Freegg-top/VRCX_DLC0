import { describe, expect, it } from 'vitest';

import { escapeHtml, formatDifferenceHtml } from './FeedDifferenceHtml';

const ADD = '<ins>{{text}}</ins>';
const DEL = '<del>{{text}}</del>';

describe('FeedDifferenceHtml', () => {
    it('escapes HTML-sensitive characters and preserves line breaks', () => {
        expect(escapeHtml(`<img src="x" onerror='alert(&)'>\nnext`)).toBe(
            '&lt;img src=&quot;x&quot; onerror=&#039;alert(&amp;)&#039;&gt;<br>next'
        );
        expect(escapeHtml(null)).toBe('');
    });

    it('renders inserted and deleted words around unchanged text', () => {
        expect(
            formatDifferenceHtml('hello old world', 'hello new world', ADD, DEL)
        ).toBe('hello <del>old</del><ins>new</ins> world');
    });

    it('marks removed and added words with the VRCX diff classes by default', () => {
        expect(formatDifferenceHtml('hello old world', 'hello new world')).toBe(
            'hello <span class="x-text-removed">old</span><span class="x-text-added">new</span> world'
        );
    });

    it('escapes changed bio content before wrapping diff markers', () => {
        expect(
            formatDifferenceHtml(
                'safe <script>alert(1)</script>',
                'safe <img src=x onerror=alert(1)>',
                ADD,
                DEL
            )
        ).toBe(
            'safe &lt;<del>script&gt;</del><ins>img src=x onerror=</ins>alert(1)<del>&lt;/script</del>&gt;'
        );
    });

    it('keeps replacement patterns in bio text as literal characters', () => {
        expect(
            formatDifferenceHtml('price', 'cost $` and $& now', ADD, DEL)
        ).toBe('<del>price</del><ins>cost $` and $&amp; now</ins>');
    });

    it('keeps line breaks outside inserted and deleted text chunks', () => {
        expect(formatDifferenceHtml('first\nold', 'first\nnew', ADD, DEL)).toBe(
            'first<br><del>old</del><ins>new</ins>'
        );
    });

    it('keeps escaped entities inside the markers', () => {
        // 新增的尖括号整段落在标记里：进标记的是转义后的实体，不会漏出裸标签。
        expect(formatDifferenceHtml('x', '<x>', ADD, DEL)).toBe(
            '<ins>&lt;</ins>x<ins>&gt;</ins>'
        );
    });

    it('never splits an escaped entity when one symbol replaces another', () => {
        // 转义代码必须整体成元：切开的话页面上会显示成 `&ltgt;` 这样的乱码。
        expect(formatDifferenceHtml('<3 you', '>3 you', ADD, DEL)).toBe(
            '<del>&lt;</del><ins>&gt;</ins>3 you'
        );
        expect(formatDifferenceHtml('a & b', 'a + b', ADD, DEL)).toBe(
            'a <del>&amp;</del><ins>+</ins> b'
        );
        expect(formatDifferenceHtml('it&apos;s', "it's", ADD, DEL)).toBe(
            'it<del>&amp;apos;</del><ins>&#039;</ins>s'
        );
    });

    it('marks a single changed character in unspaced text', () => {
        // 中文没有空格：改一个字只标那一个字，不会把整句标红标绿。
        expect(
            formatDifferenceHtml(
                '喜樂的心，乃是良藥 砂糖：Zed Yang',
                '喜樂的心，乃是良藥 白糖：Zed Yang',
                ADD,
                DEL
            )
        ).toBe('喜樂的心，乃是良藥 <del>砂</del><ins>白</ins>糖：Zed Yang');
    });

    it('marks a single changed character in a long unspaced bio', () => {
        const head = 'あ'.repeat(1000);
        const tail = 'あ'.repeat(999);
        expect(
            formatDifferenceHtml(
                `${head}砂${tail}`,
                `${head}白${tail}`,
                ADD,
                DEL
            )
        ).toBe(`${head}<del>砂</del><ins>白</ins>${tail}`);
    });

    it('marks a whole sentence inserted on a new line', () => {
        expect(
            formatDifferenceHtml(
                '第一行\n第二行',
                '第一行\n第二行\n新增的一整句',
                ADD,
                DEL
            )
        ).toBe('第一行<br>第二行<br><ins>新增的一整句</ins>');
    });

    it('marks only the English word when mixed with CJK text', () => {
        expect(
            formatDifferenceHtml(
                '我喜欢 VRChat 平台',
                '我喜欢 VRCX 平台',
                ADD,
                DEL
            )
        ).toBe('我喜欢 <del>VRChat</del><ins>VRCX</ins> 平台');
    });

    it('returns the escaped text untouched when both sides match', () => {
        expect(
            formatDifferenceHtml(
                '同样的简介\n第二行',
                '同样的简介\n第二行',
                ADD,
                DEL
            )
        ).toBe('同样的简介<br>第二行');
    });

    it('marks the whole text when one side is empty', () => {
        expect(formatDifferenceHtml('', '新增的简介', ADD, DEL)).toBe(
            '<ins>新增的简介</ins>'
        );
        expect(formatDifferenceHtml('清空的简介', '', ADD, DEL)).toBe(
            '<del>清空的简介</del>'
        );
    });

    it('marks a change on the second line only', () => {
        expect(
            formatDifferenceHtml(
                '第一行\n旧的第二行',
                '第一行\n新的第二行',
                ADD,
                DEL
            )
        ).toBe('第一行<br><del>旧</del><ins>新</ins>的第二行');
    });

    it('keeps whitespace and line breaks out of the markers', () => {
        // 行内的首尾空白留在标记外面，原文字符一个不丢。
        expect(formatDifferenceHtml('  a  ', '  b  ', ADD, DEL)).toBe(
            '  <del>a</del><ins>b</ins>  '
        );
        // 整段变化的文本里夹着换行：每一行各自包标记，换行留在外面。
        expect(formatDifferenceHtml('甲\n乙', '丙丁', ADD, DEL)).toBe(
            '<del>甲</del><br><del>乙</del><ins>丙丁</ins>'
        );
    });

    it('keeps the original spacing instead of collapsing it', () => {
        expect(formatDifferenceHtml('a  b', 'a  c', ADD, DEL)).toBe(
            'a  <del>b</del><ins>c</ins>'
        );
    });

    it('finishes quickly on pathological inputs', () => {
        const cases: Array<[string, string]> = [
            // 整段同一个字、两边完全不同：细找最长匹配会退化成 O(n²·m)。
            ['a'.repeat(2000), 'b'.repeat(2000)],
            ['あ'.repeat(2000), 'い'.repeat(2000)],
            // 词元数落在细找范围内、但匹配延伸极长的输入：靠比较次数预算收手。
            ['ab'.repeat(400), 'ba'.repeat(400)],
            // 长的无空格文本只改中间一个字。
            [
                'a'.repeat(1000) + 'X' + 'a'.repeat(999),
                'a'.repeat(1000) + 'Y' + 'a'.repeat(999)
            ]
        ];

        for (const [oldValue, newValue] of cases) {
            const started = performance.now();
            const html = formatDifferenceHtml(oldValue, newValue, ADD, DEL);
            expect(performance.now() - started).toBeLessThan(1000);
            expect(html).toContain('<del>');
            expect(html).toContain('<ins>');
        }
    });
});
