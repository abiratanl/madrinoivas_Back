jest.mock('../src/config/prisma', () => ({
  $queryRaw: jest.fn(),
}));

const prisma = require('../src/config/prisma');
const ContractModel = require('../src/models/ContractModel');

describe('Sequential contract numbers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('starts at 0001 when there is no contract for the prefix/year', async () => {
    const tx = { $queryRaw: jest.fn().mockResolvedValue([]) };

    const number = await ContractModel.generateContractNumber({
      prefix: 'MADRI',
      year: 2026,
      connection: tx,
    });

    expect(number).toBe('MADRI-2026-0001');
    // The raw query must keep the row lock and receive the prefix as a parameter
    const [strings, ...values] = tx.$queryRaw.mock.calls[0];
    expect(strings.join('')).toContain('FOR UPDATE');
    expect(values).toContain('MADRI-2026-%');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('increments and zero-pads the last number for the prefix/year', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ contract_number: 'MADRI-2026-0042' }]),
    };

    const number = await ContractModel.generateContractNumber({
      prefix: 'MADRI',
      year: 2026,
      connection: tx,
    });

    expect(number).toBe('MADRI-2026-0043');
  });

  it('keeps counting from 9999 without reusing numbers', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ contract_number: 'MADRI-2026-9999' }]),
    };

    await expect(
      ContractModel.generateContractNumber({ prefix: 'MADRI', year: 2026, connection: tx }),
    ).resolves.toBe('MADRI-2026-10000');
  });
});
