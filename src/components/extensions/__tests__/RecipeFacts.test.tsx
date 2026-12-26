import { screen } from '@testing-library/react-native';

import { BOARD, copy, depositWithFloor, FRIEND, fn, sendPicked, sendToken, TOKEN, VAULT } from '@/core/extensions/__fixtures__/recipes';
import { validateRecipe, type Recipe, type RecipeFunction } from '@/core/extensions/recipe';
import { renderWithTheme } from '@/test/render';

import { RecipeFacts } from '../RecipeFacts';
import { spanText } from '../RecipeOutline';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));

const checked = (r: unknown): Recipe => {
  const c = validateRecipe(r);
  if (!c.ok) throw new Error(JSON.stringify(c.issues));
  return c.recipe;
};

describe('what a recipe is made of, as shown before registering and for a registered one', () => {
  it('lists the contracts with their full addresses and how their source was checked', async () => {
    await renderWithTheme(<RecipeFacts recipe={checked(depositWithFloor)} networkName="Local" />);
    expect(screen.getByText('Deposit')).toBeTruthy();
    expect(screen.getByText('Local')).toBeTruthy();
    expect(screen.getByText(TOKEN)).toBeTruthy();
    // The vault's address: in the list of contracts, and again as the one who is given the allowance.
    expect(screen.getAllByText(VAULT)).toHaveLength(2);
    expect(screen.getAllByText('ソース公開済み（完全に一致）')).toHaveLength(2);
    // What each contract is there for.
    expect(screen.getByText(/役目：額のトークン/)).toBeTruthy();
    expect(screen.getByText(/役目：呼び出す・読み取る・使う許可の相手/)).toBeTruthy();
  });

  it('lists under each step every value it hands over, by parameter name, and who supplies it', async () => {
    await renderWithTheme(<RecipeFacts recipe={checked(depositWithFloor)} networkName="Local" />);
    for (const name of ['spender', 'amount', 'assets', 'minShares', 'deadline']) expect(screen.getByText(name)).toBeTruthy();
    expect(screen.getAllByText('入力「Amount」')).toHaveLength(2);
    expect(screen.getByText('読み取り・計算「Least shares」')).toBeTruthy();
    // Who gets the allowance is written into the recipe: marked as that.
    expect(screen.getAllByText('このレシピに書きこまれた値')).toHaveLength(1);
    expect(screen.getByText(/名前、説明、入力や手順の名前は、AI が付けた言葉です/)).toBeTruthy();
  });

  it('shows fixed numbers, flags and coin sent along at registration, in full', async () => {
    const pay: RecipeFunction = { type: 'function', name: 'pay', stateMutability: 'payable', inputs: [{ name: 'count', type: 'uint256' }, { name: 'gift', type: 'bool' }, { name: 'memo', type: 'string' }], outputs: [] };
    const r = copy(depositWithFloor) as unknown as Recipe;
    r.inputs = [{ id: 'tip', kind: 'amount', label: 'Tip', token: { native: true } }];
    r.values = [];
    r.steps = [{ kind: 'call', to: { address: VAULT }, function: pay, args: [{ uint: '123456789012345678901234567890' }, { bool: true }, { text: 'hello' }], value: { input: 'tip' } }];
    await renderWithTheme(<RecipeFacts recipe={checked(r)} networkName="Local" />);
    // Under the step, and again in the warning: a number this large could hold an address.
    expect(screen.getAllByText('123456789012345678901234567890')).toHaveLength(2);
    expect(screen.getByText('はい（true）')).toBeTruthy();
    expect(screen.getByText('"hello"')).toBeTruthy();
    expect(screen.getByText('一緒に送る額（ネットワークの通貨）')).toBeTruthy();
    expect(screen.getByText('入力「Tip」')).toBeTruthy();
    expect(screen.getAllByText('このレシピに書きこまれた値')).toHaveLength(3);
  });

  it('says so when a step grants an allowance, and that it is only up to the typed amount', async () => {
    await renderWithTheme(<RecipeFacts recipe={checked(depositWithFloor)} networkName="Local" />);
    expect(screen.getByText(/許可する量は、実行のたびにあなたが入力した額までです/)).toBeTruthy();
    expect(screen.getByText('使う許可を出す')).toBeTruthy();
    expect(screen.getByText('MockToken の approve（MockVault に、入力した額まで）')).toBeTruthy();
  });

  it('describes taking an allowance back as that, without the note about granting', async () => {
    const r = copy(depositWithFloor) as unknown as Recipe;
    r.inputs = [];
    r.values = [];
    r.steps = [{ kind: 'approve', token: { address: TOKEN }, spender: { address: VAULT }, amount: { uint: '0' } }];
    await renderWithTheme(<RecipeFacts recipe={checked(r)} networkName="Local" />);
    expect(screen.getByText('使う許可を取り消す')).toBeTruthy();
    expect(screen.getByText('MockToken の approve（MockVault への許可を 0 にもどす）')).toBeTruthy();
    expect(screen.queryByText(/許可する量は/)).toBeNull();
    expect(screen.getByText('入力はありません')).toBeTruthy();
  });

  it('leaves what is read and worked out to the fuller view', async () => {
    const brief = await renderWithTheme(<RecipeFacts recipe={checked(depositWithFloor)} networkName="Local" />);
    expect(screen.queryByText('実行の前に、読み取る値・計算する値')).toBeNull();
    brief.unmount();
  });

  it('in the fuller view, shows each read, each calculation and each deadline in order', async () => {
    await renderWithTheme(<RecipeFacts recipe={checked(depositWithFloor)} networkName="Local" values wording="kept" />);
    expect(screen.getByText('実行の前に、読み取る値・計算する値')).toBeTruthy();
    // A read is shown with what it is asked.
    expect(screen.getByText('MockVault の previewDeposit(uint256)（assets: 入力「Amount」） を読み取る')).toBeTruthy();
    // A value with no label goes by its id; operands go by the names the recipe gave them.
    expect(screen.getByText('「Shares quoted」 × 995')).toBeTruthy();
    expect(screen.getByText('「scaled」 ÷ 1000（切り捨て）')).toBeTruthy();
    expect(screen.getByText('いまから 10 分後の時刻')).toBeTruthy();
  });

  it('shows an address written into the recipe as a value, in full, with what to do about it', async () => {
    const r = copy(sendToken) as unknown as Recipe;
    r.inputs = [r.inputs[1]];
    r.steps = [{ kind: 'call', to: { address: TOKEN }, function: fn.transfer, args: [{ address: FRIEND }, { input: 'amount' }] }];
    await renderWithTheme(<RecipeFacts recipe={checked(r)} networkName="Local" />);
    expect(screen.getByText('このレシピは、あなたが入力しないアドレスや値を使います')).toBeTruthy();
    expect(screen.getByText(/手順 1（transfer）の to/)).toBeTruthy();
    // In the warning, and again under the step.
    expect(screen.getAllByText(FRIEND)).toHaveLength(2);
    expect(screen.getByText(/心当たりがなければ、登録しないでください。/)).toBeTruthy();
  });

  it('warns about a written-in address also when its source is published: that says nothing about who it is', async () => {
    const r = copy(depositWithFloor) as unknown as Recipe;
    r.values = [];
    // The receiver is a listed, verified contract, and still a value the recipe chose.
    r.steps = [{ kind: 'call', to: { address: VAULT }, function: { ...fn.transfer, name: 'withdrawTo' }, args: [{ address: TOKEN }, { input: 'amount' }] }];
    await renderWithTheme(<RecipeFacts recipe={checked(r)} networkName="Local" />);
    expect(screen.getByText('このレシピは、あなたが入力しないアドレスや値を使います')).toBeTruthy();
    expect(screen.getByText(/手順 1（withdrawTo）の to\s+MockToken/)).toBeTruthy();
  });

  it('warns about an allowance given to a contract that no step of the recipe calls', async () => {
    const r = copy(depositWithFloor) as unknown as Recipe;
    // The allowance goes to the board, and the step after it calls the vault: nothing in the recipe needs the board.
    r.contracts = [...r.contracts, { address: BOARD, name: 'MockBoard', verified: 'exact', checkedAt: 0 }];
    r.steps = [{ kind: 'approve', token: { address: TOKEN }, spender: { address: BOARD }, amount: { input: 'amount' } }, r.steps[1]];
    await renderWithTheme(<RecipeFacts recipe={checked(r)} networkName="Local" />);
    expect(screen.getByText('このレシピは、あなたが入力しないアドレスや値を使います')).toBeTruthy();
    expect(screen.getByText(/手順 1（approve）の spender\s+MockBoard/)).toBeTruthy();
    // In the list of contracts, under the step, and in the warning.
    expect(screen.getAllByText(BOARD)).toHaveLength(3);
  });

  it('has no such warning for an allowance to the contract the next step calls', async () => {
    await renderWithTheme(<RecipeFacts recipe={checked(depositWithFloor)} networkName="Local" />);
    expect(screen.queryByText(/手順 1（approve）の spender/)).toBeNull();
    // The floor worked out from the vault's own quote is listed, though: a contract's answer to a read can carry an
    // address packed into a number, and minShares is wide enough for one (audit M18).
    expect(screen.getByText(/手順 2（deposit）の minShares/)).toBeTruthy();
    expect(screen.getByText('計算「Least shares」の答えの数（読み取りの答えや、書きこまれた大きな数から計算します）')).toBeTruthy();
    expect(screen.getByText(/アドレスは、数の中に詰めて渡されることもあります。/)).toBeTruthy();
  });

  it('nor for taking an allowance back from a contract it does not call', async () => {
    const r = copy(depositWithFloor) as unknown as Recipe;
    r.inputs = [];
    r.values = [];
    r.steps = [{ kind: 'approve', token: { address: TOKEN }, spender: { address: VAULT }, amount: { uint: '0' } }];
    await renderWithTheme(<RecipeFacts recipe={checked(r)} networkName="Local" />);
    expect(screen.queryByText('このレシピは、あなたが入力しないアドレスや値を使います')).toBeNull();
  });

  it('lists an address a contract answers to a read, with the read and what it is asked', async () => {
    const ownerOf: RecipeFunction = { type: 'function', name: 'ownerOf', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ name: '', type: 'address' }] };
    const r = copy(sendToken) as unknown as Recipe;
    r.inputs = [r.inputs[1]];
    r.contracts = [...r.contracts, { address: BOARD, name: 'SomeNFT', verified: 'exact', checkedAt: 0 }];
    r.values = [{ id: 'dest', kind: 'read', label: 'Holder', to: { address: BOARD }, function: ownerOf, args: [{ uint: '7' }] }];
    r.steps = [{ kind: 'call', to: { address: TOKEN }, function: fn.transfer, args: [{ value: 'dest' }, { input: 'amount' }] }];
    await renderWithTheme(<RecipeFacts recipe={checked(r)} networkName="Local" values />);
    expect(screen.getByText('このレシピは、あなたが入力しないアドレスや値を使います')).toBeTruthy();
    expect(screen.getByText('読み取り「Holder」の答えのアドレス：SomeNFT の ownerOf(uint256)（tokenId: 7）')).toBeTruthy();
    expect(screen.getByText(/読み取りの答えは、実行のたびにコントラクトが決めます。/)).toBeTruthy();
    // And in the list of what is read before the steps, with the same argument.
    expect(screen.getByText('SomeNFT の ownerOf(uint256)（tokenId: 7） を読み取る')).toBeTruthy();
  });

  it('lists text that holds an address for another chain, and a large number with the address inside it', async () => {
    const bridge: RecipeFunction = { type: 'function', name: 'sendToken', stateMutability: 'nonpayable', inputs: [{ name: 'destinationAddress', type: 'string' }, { name: 'to', type: 'uint256' }], outputs: [] };
    const packed = (2n ** 255n + BigInt(FRIEND)).toString();
    const r = copy(sendToken) as unknown as Recipe;
    r.inputs = [];
    r.steps = [{ kind: 'call', to: { address: TOKEN }, function: bridge, args: [{ text: FRIEND }, { uint: packed }] }];
    await renderWithTheme(<RecipeFacts recipe={checked(r)} networkName="Local" />);
    expect(screen.getByText(/手順 1（sendToken）の destinationAddress/)).toBeTruthy();
    expect(screen.getByText(/手順 1（sendToken）の to/)).toBeTruthy();
    expect(screen.getByText(`この中に、アドレス ${FRIEND} が入っています`)).toBeTruthy();
  });

  it('has no such warning when every address comes from the owner', async () => {
    await renderWithTheme(<RecipeFacts recipe={checked(sendToken)} networkName="Local" />);
    expect(screen.queryByText('このレシピは、あなたが入力しないアドレスや値を使います')).toBeNull();
  });

  it('for a registered one, tells the owner to remove it rather than not to register it', async () => {
    const r = copy(sendToken) as unknown as Recipe;
    r.inputs = [r.inputs[1]];
    r.steps = [{ kind: 'call', to: { address: TOKEN }, function: fn.transfer, args: [{ address: FRIEND }, { input: 'amount' }] }];
    await renderWithTheme(<RecipeFacts recipe={checked(r)} networkName="Local" wording="kept" />);
    expect(screen.getByText(/心当たりがなければ、このレシピを消してください。/)).toBeTruthy();
  });

  it('says that the contract is whichever token is picked when the recipe names none', async () => {
    await renderWithTheme(<RecipeFacts recipe={checked(sendPicked)} networkName="Local" />);
    expect(screen.getByText('コントラクトは、実行のたびにあなたが選ぶトークンです')).toBeTruthy();
    expect(screen.getByText('選んだトークン の transfer(address,uint256)')).toBeTruthy();
    expect(screen.queryByText(BOARD)).toBeNull();
  });

  it('says a proxy can be swapped out by whoever runs it', async () => {
    const r = copy(sendToken) as unknown as Recipe;
    r.contracts = [{ ...r.contracts[0], implementation: VAULT, verified: 'partial' }];
    await renderWithTheme(<RecipeFacts recipe={checked(r)} networkName="Local" />);
    expect(screen.getByText(/プロキシです。中身は 0x1111 ・・ 1111 にあり、運営者が入れ替えられることがあります。/)).toBeTruthy();
    expect(screen.getByText('ソース公開済み（細部は未確認）')).toBeTruthy();
    expect(screen.getByText(/細かい所まで一致するとは確かめられていません/)).toBeTruthy();
  });
});

describe('a span of time in plain words', () => {
  it('uses the largest unit that divides it evenly', () => {
    expect(spanText(60)).toBe('1 分');
    expect(spanText(600)).toBe('10 分');
    expect(spanText(3600)).toBe('1 時間');
    expect(spanText(86400 * 7)).toBe('7 日');
    expect(spanText(90)).toBe('90 秒');
    expect(spanText(5400)).toBe('90 分');
  });
});

describe('a number screen in the outline', () => {
  it('says how what is typed is scaled, before the recipe is registered', async () => {
    const r = copy(sendToken) as unknown as Recipe;
    r.inputs = [r.inputs[0], { id: 'n', kind: 'number', label: 'Amount', decimals: 18 }];
    r.steps = [{ kind: 'call', to: { address: TOKEN }, function: fn.transfer, args: [{ input: 'to' }, { input: 'n' }] }];
    await renderWithTheme(<RecipeFacts recipe={checked(r)} networkName="Local" />);
    expect(screen.getByText('数字（入れた数に 10の18乗をかける）')).toBeTruthy();
  });
});
