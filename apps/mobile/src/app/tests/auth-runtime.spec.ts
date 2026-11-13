import type { SessionManager } from '../../features/auth/services/session-manager';
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('../../features/auth/storage/refresh-token.storage', () => ({ refreshStorage: {
  get: () => Promise.resolve(mockSaved), set: async (value: string) => { mockSaved=value; }, clear: async()=>{mockSaved=null;},
} }));
jest.mock('../local-storage', () => ({ localFeatures: { deleteOwner: (owner: string) => mockCleanup(owner) } }));
let mockSaved: string|null=null;
const mockCleanup=jest.fn(async (_owner:string)=>{});
const savedUrl=process.env.EXPO_PUBLIC_API_URL;
let restoreFetch: jest.SpyInstance;
beforeEach(()=>{
  jest.resetModules();mockSaved=null;mockCleanup.mockClear();process.env.EXPO_PUBLIC_API_URL='https://synthetic.example.invalid';
  restoreFetch=jest.spyOn(globalThis,'fetch').mockImplementation(async(url)=>({ok:true,json:async()=>String(url).endsWith('/users/me')?{ok:true}:
    String(url).endsWith('/logout')?{ok:true}:{accessToken:'synthetic',refreshToken:'synthetic-refresh',expiresIn:300,user:{id:'owner',email:'owner@example.invalid',roles:['user'],emailVerified:true}}} as Response));
});
afterEach(()=>{restoreFetch.mockRestore();if(savedUrl===undefined)delete process.env.EXPO_PUBLIC_API_URL;else process.env.EXPO_PUBLIC_API_URL=savedUrl;});
it('actual root API returns a receipt inside authorized without logging out or cleaning local data',async()=>{
  const root=await import('../auth-runtime');const manager=root.authManager as SessionManager;
  expect(manager.getSnapshot().status).toBe('restoring');
  await manager.restore();
  expect(manager.getSnapshot().status).toBe('signed-out');
  await manager.login({email:'synthetic',password:'synthetic'});const epoch=manager.sessionEpoch;
  await expect(manager.authorized(token=>root.authApi!.deleteAccount({},token))).resolves.toEqual({ok:true});
  expect(manager.sessionEpoch).toBe(epoch);expect(manager.getSnapshot().status).toBe('signed-in');expect(mockCleanup).not.toHaveBeenCalled();
});
it('actual root account action owns notice/teardown/cleanup instead of hiding them in the transport',async()=>{
  const root=await import('../auth-runtime');await root.authManager!.restore();await root.authManager!.login({email:'synthetic',password:'synthetic'});
  const notice=jest.fn(()=>expect(root.authManager!.getSnapshot().status).toBe('signed-in'));
  await expect(root.accountActions!.deleteAccount({hasPassword:false,currentPassword:''},notice)).resolves.toMatchObject({serverConfirmed:true,localDataCleared:true});
  expect(notice).toHaveBeenCalledTimes(1);expect(mockCleanup).toHaveBeenCalledWith('owner');expect(root.authManager!.getSnapshot().status).toBe('signed-out');
  expect(restoreFetch.mock.calls.filter(([url,init])=>String(url).endsWith('/users/me')&&init?.method==='DELETE')).toHaveLength(1);
});
