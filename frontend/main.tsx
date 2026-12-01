import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MotionConfig} from 'motion/react';
import App from './App';
import './styles.css';
class ErrorBoundary extends React.Component<{children:React.ReactNode},{failed:boolean}>{state={failed:false};static getDerivedStateFromError(){return{failed:true};}render(){return this.state.failed?<main className="fatal"><h1>เปิดตารางเรียนไม่สำเร็จ</h1><p>ลองโหลดหน้าใหม่อีกครั้ง ข้อมูลนำเข้าจะต้องเลือกใหม่</p><button onClick={()=>location.reload()}>โหลดใหม่</button></main>:this.props.children;}}
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false,gcTime:0},mutations:{retry:false}}});
createRoot(document.getElementById('root')!).render(<React.StrictMode><ErrorBoundary><QueryClientProvider client={client}><MotionConfig reducedMotion="user"><App/></MotionConfig></QueryClientProvider></ErrorBoundary></React.StrictMode>);
