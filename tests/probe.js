import { connect } from './client.js';

const client = await connect('--fixtures');
try {
  const result = await client.callTool({ name: 'hear_fixture', arguments: { sample: process.argv[2] } });
  if (result.isError) throw new Error(result.content[0].text);
  process.stdout.write(JSON.stringify(result.content));
} finally {
  await client.close();
}
