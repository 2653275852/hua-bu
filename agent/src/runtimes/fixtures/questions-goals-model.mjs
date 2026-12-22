import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import { writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
export const name = 'canvas-question-goal-fixture';
export const inject = ['llm'];
const texts = message => message?.content?.filter(block => block.type === 'text').map(block => block.text).join('') || '';

export function apply(ctx) {
    const root = process.env.CANVAS_LIFECYCLE_TEST_DIRECTORY;
    if (!root) throw new Error('Isolated fixture directory is required');
    class Fake extends LlmAdapter {
        async *stream(options) {
            const messages = options.messages;
            const first = messages.find(message => message.role === 'user' && message.source?.kind === 'user');
            const results = messages.filter(message => message.role === 'tool');
            let block, call;
            if (texts(first).includes('question-case')) {
                if (!results.length) call = { name: 'ask_user_question', arguments: JSON.stringify({ questions: [{ id: 'issue', question: 'Which problem?', options: [{ label: 'Picture', description: 'Picture issue' }, { label: 'Sound', description: 'Sound issue' }] }] }) };
                else {
                    await writeFile(join(root, 'question-result.json'), JSON.stringify(results.map(texts)));
                    block = { type: 'text', text: 'Question answered.' };
                }
            } else {
                const created = results.map(texts).map(text => { try { return JSON.parse(text); } catch { return null; } }).find(value => value?.goal);
                const rounds = messages.filter(message => message.role === 'user' && message.source?.kind === 'goal' && message.source.round > 0);
                if (!created) call = { name: 'create_goal', arguments: JSON.stringify({ objective: 'Perform an isolated automatic continuation and complete it', max_goal_rounds: 2 }) };
                else if (!rounds.length) block = { type: 'text', text: 'Starting automatic follow-up.' };
                else if (!messages.some(message => message.role === 'assistant' && message.content?.some(part => part.type === 'tool-call' && part.name === 'update_goal'))) {
                    await writeFile(join(root, 'goal-round-started'), '1');
                    while (true) {
                        try { await readFile(join(root, 'release-goal')); break; } catch (error) { if (error.code !== 'ENOENT') throw error; }
                        await delay(10, undefined, { signal: options.signal });
                    }
                    call = { name: 'update_goal', arguments: JSON.stringify({ goal_id: created.goal.id, revision: created.goal.revision, action: 'complete' }) };
                } else block = { type: 'text', text: 'Goal completed after automatic follow-up.' };
            }
            if (call) block = { type: 'tool-call', id: 'fixture-' + Math.random(), ...call };
            yield { type: 'block-start', index: 0, blockType: block.type };
            yield { type: 'block-end', index: 0, block };
            yield { type: 'finish', reason: { kind: call ? 'tool-calls' : 'stop' } };
        }
    }
    ctx.llm.registerAdapter(['canvas-test'], new Fake());
}
