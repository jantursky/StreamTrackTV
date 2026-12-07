import { CaptureView } from '@/views/CaptureView'
import { section } from '@/views/section'

const page = section(CaptureView, 'capture')

export const generateMetadata = page.generateMetadata
export default page.Page
