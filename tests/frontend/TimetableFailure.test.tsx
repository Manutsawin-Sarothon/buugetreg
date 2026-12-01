import {afterEach,it,expect,vi} from 'vitest';
import {render,screen,cleanup} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import App from '../../frontend/App';
vi.mock('../../frontend/api',async()=>{const actual=await vi.importActual<typeof import('../../frontend/api')>('../../frontend/api');return{...actual,getStatus:()=>Promise.resolve({authenticated:true,loginEnabled:true,csrfToken:'TEST_CSRF',expiresAt:Date.now()+900000}),api:()=>Promise.reject(new actual.ApiError('INVALID_INPUT',400,'รูปแบบคำขอไม่ถูกต้อง'))};});
afterEach(cleanup);
it('shows a fetch failure after Login without claiming that the semester or today has no classes',async()=>{render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}><App/></QueryClientProvider>);expect(await screen.findByRole('heading',{name:'โหลดตารางเรียนไม่สำเร็จ'})).toBeInTheDocument();expect(screen.queryByRole('heading',{name:'ยังไม่มีตารางเรียนสำหรับเทอมนี้'})).not.toBeInTheDocument();expect(screen.queryByText('วันนี้ไม่มีคาบเรียนที่เหลือแล้ว')).not.toBeInTheDocument();expect(screen.getByText('ยังไม่มีข้อมูลตารางเรียนที่ตรวจสอบแล้ว')).toBeInTheDocument();expect(screen.getByRole('button',{name:'โหลดตารางเรียนอีกครั้ง'})).toBeEnabled();});
