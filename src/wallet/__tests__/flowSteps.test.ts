import { flowSteps } from '../flowSteps';
import { sendDraft } from '../sendDraft';
import { tokenDraft } from '../tokenDraft';

describe('the steps of a flow that have been visited', () => {
  beforeEach(() => {
    flowSteps.reset('send');
    flowSteps.reset('token');
  });

  it('remembers each step once, in the order they were first seen', () => {
    flowSteps.visit('send', 1);
    flowSteps.visit('send', 2);
    flowSteps.visit('send', 1);
    expect(flowSteps.get('send')).toEqual([1, 2]);
    expect(flowSteps.get('token')).toEqual([]);
  });

  it('tells its listeners only when something changes', () => {
    const heard = jest.fn();
    const stop = flowSteps.subscribe(heard);
    flowSteps.visit('send', 1);
    flowSteps.visit('send', 1);
    expect(heard).toHaveBeenCalledTimes(1);
    flowSteps.reset('send');
    flowSteps.reset('send');
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    flowSteps.visit('send', 3);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('is forgotten when the draft of its flow is emptied', () => {
    flowSteps.visit('send', 1);
    flowSteps.visit('token', 2);
    sendDraft.reset();
    expect(flowSteps.get('send')).toEqual([]);
    expect(flowSteps.get('token')).toEqual([2]);
    tokenDraft.clear();
    expect(flowSteps.get('token')).toEqual([]);
  });
});
